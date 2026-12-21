#!/usr/bin/env python3
"""Retain the current release and one verified rollback release. Dry-run by default."""

import argparse
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

RELEASE = re.compile(r"[a-f0-9]{40}-[a-f0-9]{12}")
IMAGE_ID = re.compile(r"sha256:[a-f0-9]{64}")


def docker(*args):
    result = subprocess.run(["docker", *args], capture_output=True, text=True)
    if result.returncode:
        # Do not include arbitrary Docker output, which may contain private config.
        raise RuntimeError(f"Docker command failed: {' '.join(args[:3])}")
    return result.stdout


class Cleaner:
    def __init__(self, root, command=docker, legacy_releases=()):
        self.root = Path(root).absolute()
        self.releases = self.root / "releases"
        self.shared = self.root / "shared"
        self.command = command
        self.legacy_releases = set(legacy_releases)
        if any(not re.fullmatch(r"[a-f0-9]{7}-ip[0-9]+", name) for name in self.legacy_releases):
            raise ValueError("Invalid explicitly approved legacy release name")
        for directory in (self.root, self.releases, self.shared):
            if not directory.is_dir() or directory.resolve() != directory:
                raise ValueError(f"Deployment directory must be real: {directory}")
        self.state_file = self.shared / "release-history.json"
        if self.state_file.is_symlink():
            raise ValueError("Release history must not be a symlink")

    def release_path(self, value):
        path = Path(value)
        if not path.is_absolute():
            path = self.releases / path
        if (path.parent != self.releases
                or not (RELEASE.fullmatch(path.name) or path.name in self.legacy_releases)
                or path.is_symlink() or not path.is_dir()):
            raise ValueError(f"Invalid release directory: {path}")
        return path

    def current_path(self):
        pointer = self.root / "current"
        if not pointer.is_symlink():
            raise ValueError("current must be a release symlink")
        return self.release_path(pointer.resolve(strict=True))

    def read_state(self):
        if not self.state_file.exists():
            return None
        state = json.loads(self.state_file.read_text())
        if (state.get("version") != 1 or not isinstance(state.get("records"), dict)
                or not RELEASE.fullmatch(str(state.get("current", "")))
                or not RELEASE.fullmatch(str(state.get("previous", "")))
                or state["current"] == state["previous"]):
            raise ValueError("Invalid release history")
        return state

    @staticmethod
    def images(site, api):
        for repository, value in (("dblog-site", site), ("dblog-api", api)):
            if not isinstance(value, str) or not re.fullmatch(
                    repository + r":[a-f0-9]{40}-[a-f0-9]{12}", value):
                raise ValueError(f"Invalid {repository} image reference")
        return {"site": site, "api": api}

    def history(self, current, previous=None, current_images=None, previous_images=None):
        state = self.read_state()
        if previous is None:
            if not state or state["current"] != current.name:
                raise ValueError("Current release is not recorded; supply verified release/image mappings")
            previous_path = self.release_path(state["previous"])
            records = state["records"]
        else:
            supplied = self.release_path(previous)
            if supplied == current:
                # Re-publishing identical content must not forget the rollback release.
                if not state or state["current"] != current.name:
                    raise ValueError("Cannot bootstrap history from a single release")
                previous_path = self.release_path(state["previous"])
                records = dict(state["records"])
                if current_images:
                    records[current.name] = current_images
            else:
                previous_path = supplied
                if not current_images or not previous_images:
                    raise ValueError("Both releases need explicit image mappings")
                records = {current.name: current_images, supplied.name: previous_images}
        kept = {}
        for name in (current.name, previous_path.name):
            values = records.get(name, {})
            kept[name] = self.images(values.get("site"), values.get("api"))
        return {"version": 1, "current": current.name,
                "previous": previous_path.name, "records": kept}

    def containers(self):
        identifiers = self.command("ps", "-aq").split()
        if not identifiers:
            raise RuntimeError("No deployment containers found")
        data = json.loads(self.command("inspect", *identifiers))
        if len(data) != len(identifiers):
            raise RuntimeError("Incomplete container inventory")
        for container in data:
            if not IMAGE_ID.fullmatch(container.get("Image", "")):
                raise ValueError("Invalid container image ID")
        return data

    def image_id(self, reference):
        value = self.command("image", "inspect", "--format", "{{.Id}}", reference).strip()
        if not IMAGE_ID.fullmatch(value):
            raise ValueError("Invalid Docker image ID")
        return value

    def plan(self, previous=None, current_images=None, previous_images=None):
        current = self.current_path()
        state = self.history(current, previous, current_images, previous_images)
        keep = {state["current"], state["previous"]}
        remove = []
        for path in sorted(self.releases.iterdir()):
            # Refuse symlinks and unknown directories instead of following/guessing them.
            self.release_path(path)
            if path.name not in keep:
                remove.append(path)
        containers = self.containers()
        protected_ids = {container["Image"] for container in containers}
        references = {image for record in state["records"].values() for image in record.values()}
        protected_ids.update(self.image_id(reference) for reference in references)
        for container in containers:
            for mount in container.get("Mounts", []):
                if mount.get("Type") != "bind":
                    continue
                source = Path(mount["Source"])
                for path in remove:
                    if source == path or path in source.parents:
                        raise ValueError(f"Container still mounts old release: {path.name}")
                    # A bind to current is safe; another symlink must not hide an old mount.
                    resolved = source.resolve()
                    if resolved == path or path in resolved.parents:
                        raise ValueError(f"Container mount resolves into old release: {path.name}")
        tagged = []
        for line in self.command("image", "ls", "--format", "{{.Repository}}:{{.Tag}}").splitlines():
            if line.startswith(("dblog-site:", "dblog-api:")) and not line.endswith(":<none>"):
                tagged.append(line)
        delete_images = []
        protected_images = []
        for reference in sorted(set(tagged)):
            identifier = self.image_id(reference)
            if identifier in protected_ids:
                protected_images.append(reference)
            else:
                delete_images.append(reference)
        return {"state": state, "remove": remove, "images": delete_images,
                "protected_images": protected_images,
                "protected_ids": protected_ids, "references": references}

    def save_state(self, state):
        fd, name = tempfile.mkstemp(dir=self.shared, prefix=".release-history.")
        try:
            with os.fdopen(fd, "w") as target:
                json.dump(state, target, indent=2)
                target.write("\n")
                target.flush()
                os.fsync(target.fileno())
            os.replace(name, self.state_file)
        finally:
            if os.path.exists(name):
                os.unlink(name)

    def apply(self, plan, prune_cache=True):
        if self.current_path().name != plan["state"]["current"]:
            raise ValueError("Current release changed after planning")
        # Recheck live dependencies before any deletion, even for a caller-held lock.
        containers = self.containers()
        for container in containers:
            if container["Image"] not in plan["protected_ids"]:
                raise ValueError("Container images changed after planning")
            for mount in container.get("Mounts", []):
                if mount.get("Type") == "bind":
                    source = Path(mount["Source"])
                    for path in plan["remove"]:
                        if any(p == path or path in p.parents for p in (source, source.resolve())):
                            raise ValueError("Container mounts changed after planning")
        for reference in plan["references"]:
            if self.image_id(reference) not in plan["protected_ids"]:
                raise ValueError("Retained image mapping changed after planning")
        for reference in plan["images"]:
            if self.image_id(reference) in plan["protected_ids"]:
                raise ValueError("Deletion image mapping changed after planning")
        # Save mappings before deleting. A failed cleanup can be retried without guessing.
        self.save_state(plan["state"])
        for path in plan["remove"]:
            self.release_path(path)
            shutil.rmtree(path)
        for reference in plan["images"]:
            # No --force: never override container or image dependencies.
            self.command("image", "rm", reference)
        if prune_cache:
            self.command("builder", "prune", "--all", "--force", "--keep-storage", "2GB")


@contextlib.contextmanager
def deployment_lock(cleaner, held=False):
    if held:
        # Publisher passes its actual inherited lock descriptor, not just a boolean claim.
        descriptor = int(os.environ.get("DBLOG_DEPLOY_LOCK_FD", "-1"))
        expected = (cleaner.shared / "deploy.lock").stat()
        actual = os.fstat(descriptor)
        if (actual.st_dev, actual.st_ino) != (expected.st_dev, expected.st_ino):
            raise ValueError("Invalid inherited deployment lock")
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    else:
        with (cleaner.shared / "deploy.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default="/opt/dblog")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--lock-held", action="store_true")
    parser.add_argument("--previous")
    parser.add_argument("--current-site")
    parser.add_argument("--current-api")
    parser.add_argument("--previous-site")
    parser.add_argument("--previous-api")
    parser.add_argument("--no-prune-cache", action="store_true")
    parser.add_argument("--legacy-release", action="append", default=[],
                        help="Explicitly verified early release directory (one-time cleanup)")
    args = parser.parse_args()
    cleaner = Cleaner(args.root, legacy_releases=args.legacy_release)
    current_images = None
    previous_images = None
    if args.current_site or args.current_api:
        current_images = cleaner.images(args.current_site, args.current_api)
    if args.previous_site or args.previous_api:
        previous_images = cleaner.images(args.previous_site, args.previous_api)
    with deployment_lock(cleaner, args.lock_held):
        plan = cleaner.plan(args.previous, current_images, previous_images)
        print(json.dumps({
            "mode": "apply" if args.apply else "dry-run",
            "keep_releases": [plan["state"]["current"], plan["state"]["previous"]],
            "delete_releases": [path.name for path in plan["remove"]],
            "delete_images": plan["images"],
            "protected_images": plan["protected_images"],
            "prune_build_cache_to": None if args.no_prune_cache else "2GB",
        }, indent=2), flush=True)
        if args.apply:
            cleaner.apply(plan, prune_cache=not args.no_prune_cache)
            print("Release cleanup completed.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, KeyError, TypeError) as error:
        raise SystemExit(f"Release cleanup refused/failed: {error}")
