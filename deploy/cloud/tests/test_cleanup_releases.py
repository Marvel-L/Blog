import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

MODULE = Path(__file__).resolve().parents[1] / "cleanup-releases.py"
SPEC = importlib.util.spec_from_file_location("cleanup_releases", MODULE)
cleanup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cleanup)


def release(number):
    return f"{number:040x}-{number:012x}"


def identifier(number):
    return f"sha256:{number:064x}"


class DockerFixture:
    def __init__(self):
        self.tags = {}
        self.containers = []
        self.calls = []
        self.fail_prefix = ()

    def __call__(self, *args):
        self.calls.append(args)
        if self.fail_prefix and args[:len(self.fail_prefix)] == self.fail_prefix:
            raise RuntimeError("Docker command failed")
        if args == ("ps", "-aq"):
            return "\n".join(str(i) for i in range(len(self.containers)))
        if args[0] == "inspect":
            return json.dumps(self.containers)
        if args[:2] == ("image", "ls"):
            return "\n".join(self.tags)
        if args[:2] == ("image", "inspect"):
            if args[-1] not in self.tags:
                raise RuntimeError("Missing image")
            return self.tags[args[-1]]
        if args[:2] == ("image", "rm"):
            del self.tags[args[-1]]
        return ""


class CleanupTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        (self.root / "releases").mkdir()
        (self.root / "shared").mkdir()
        for number in (1, 2, 3):
            directory = self.root / "releases" / release(number)
            directory.mkdir()
            (directory / "index.html").write_text(f"version {number}")
        (self.root / "current").symlink_to(self.root / "releases" / release(3))
        self.docker = DockerFixture()
        for number in (1, 2, 3):
            self.docker.tags[f"dblog-site:{release(number)}"] = identifier(number)
            self.docker.tags[f"dblog-api:{release(number)}"] = identifier(number + 10)
        self.docker.tags["postgres:17.7-alpine"] = identifier(20)
        self.docker.containers = [{"Image": identifier(3), "Mounts": []},
                                  {"Image": identifier(12), "Mounts": []},
                                  {"Image": identifier(20), "Mounts": []}]
        self.cleaner = cleanup.Cleaner(self.root, self.docker)
        self.current = cleanup.Cleaner.images(
            f"dblog-site:{release(3)}", f"dblog-api:{release(2)}")
        self.previous = cleanup.Cleaner.images(
            f"dblog-site:{release(2)}", f"dblog-api:{release(2)}")

    def plan(self):
        return self.cleaner.plan(release(2), self.current, self.previous)

    def test_dry_run_deletes_nothing(self):
        plan = self.plan()
        self.assertEqual([p.name for p in plan["remove"]], [release(1)])
        self.assertTrue((self.root / "releases" / release(1)).exists())
        self.assertFalse(self.cleaner.state_file.exists())
        self.assertFalse(any(call[:2] == ("image", "rm") for call in self.docker.calls))

    def test_apply_keeps_two_versions_and_third_party_images(self):
        self.cleaner.apply(self.plan())
        self.assertEqual({p.name for p in self.cleaner.releases.iterdir()},
                         {release(2), release(3)})
        self.assertIn("postgres:17.7-alpine", self.docker.tags)
        self.assertIn(f"dblog-api:{release(2)}", self.docker.tags)
        self.assertNotIn(f"dblog-api:{release(3)}", self.docker.tags)
        self.assertIn(("builder", "prune", "--all", "--force", "--keep-storage", "2GB"),
                      self.docker.calls)
        self.assertFalse(any("volume" in call or "--force" in call[:3]
                             for call in self.docker.calls))

    def test_reused_older_backend_survives_even_when_release_is_deleted(self):
        self.current["api"] = self.previous["api"] = f"dblog-api:{release(1)}"
        self.docker.containers[1]["Image"] = identifier(11)
        self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertFalse((self.cleaner.releases / release(1)).exists())
        self.assertIn(f"dblog-api:{release(1)}", self.docker.tags)

    def test_idempotent_publish_preserves_original_previous(self):
        self.cleaner.apply(self.plan(), prune_cache=False)
        plan = self.cleaner.plan(release(3), self.current, self.current)
        self.assertEqual(plan["state"]["previous"], release(2))
        self.assertEqual(plan["remove"], [])
        self.cleaner.apply(plan, prune_cache=False)
        self.assertEqual(self.cleaner.plan()["state"]["previous"], release(2))

    def test_hardlinked_surviving_file_is_unchanged(self):
        old = self.cleaner.releases / release(1) / "shared.txt"
        kept = self.cleaner.releases / release(3) / "shared.txt"
        old.write_text("shared inode")
        os.link(old, kept)
        self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertEqual(kept.read_text(), "shared inode")

    def test_missing_history_refuses_automatic_deletion(self):
        with self.assertRaisesRegex(ValueError, "not recorded"):
            self.cleaner.plan()

    def test_unknown_new_current_refuses_to_guess_previous(self):
        self.cleaner.save_state(self.plan()["state"])
        (self.root / "current").unlink()
        (self.root / "current").symlink_to(self.cleaner.releases / release(2))
        with self.assertRaisesRegex(ValueError, "not recorded"):
            self.cleaner.plan()

    def test_unsafe_paths_symlinks_and_unknown_directories(self):
        for value in ("../outside", str(self.root), "/tmp/other"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.cleaner.release_path(value)
        unknown = self.cleaner.releases / "unknown"
        unknown.mkdir()
        with self.assertRaisesRegex(ValueError, "Invalid release"):
            self.plan()
        unknown.rmdir()
        (self.cleaner.releases / release(4)).symlink_to(self.root)
        with self.assertRaisesRegex(ValueError, "Invalid release"):
            self.plan()

    def test_direct_bind_to_old_release_refuses_deletion(self):
        self.docker.containers[0]["Mounts"] = [{
            "Type": "bind", "Source": str(self.cleaner.releases / release(1) / "index.html")}]
        with self.assertRaisesRegex(ValueError, "mounts old"):
            self.plan()
        self.assertTrue((self.cleaner.releases / release(1)).exists())

    def test_legacy_release_needs_explicit_verified_name(self):
        legacy = self.cleaner.releases / "1940cfd-ip1"
        legacy.mkdir()
        with self.assertRaisesRegex(ValueError, "Invalid release"):
            self.plan()
        self.cleaner = cleanup.Cleaner(self.root, self.docker, ["1940cfd-ip1"])
        self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertFalse(legacy.exists())
        with self.assertRaisesRegex(ValueError, "legacy release name"):
            cleanup.Cleaner(self.root, self.docker, ["../outside"])

    def test_current_symlink_bind_and_volumes_are_protected(self):
        self.docker.containers[0]["Mounts"] = [
            {"Type": "bind", "Source": str(self.root / "current" / "index.html")},
            {"Type": "volume", "Source": "/var/lib/docker/volumes/database/_data"}]
        self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertTrue((self.root / "current" / "index.html").is_file())

    def test_stopped_container_image_and_its_alias_survive(self):
        self.docker.containers.append({"Image": identifier(1), "Mounts": [],
                                       "State": {"Running": False}})
        self.docker.tags["dblog-site:legacy-alias"] = identifier(1)
        self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertIn(f"dblog-site:{release(1)}", self.docker.tags)
        self.assertIn("dblog-site:legacy-alias", self.docker.tags)

    def test_docker_inventory_failure_cannot_delete_files(self):
        self.docker.fail_prefix = ("image", "inspect")
        with self.assertRaises(RuntimeError):
            self.plan()
        self.assertTrue((self.cleaner.releases / release(1)).is_dir())
        self.assertFalse(self.cleaner.state_file.exists())

    def test_docker_delete_failure_keeps_current_and_retry_metadata(self):
        self.docker.fail_prefix = ("image", "rm")
        with self.assertRaises(RuntimeError):
            self.cleaner.apply(self.plan(), prune_cache=False)
        self.assertTrue((self.root / "current" / "index.html").is_file())
        self.assertEqual(self.cleaner.read_state()["previous"], release(2))
        self.docker.fail_prefix = ()
        self.cleaner.apply(self.cleaner.plan(), prune_cache=False)

    def test_dependency_change_between_plan_and_apply_refuses_deletion(self):
        plan = self.plan()
        self.docker.containers.append({"Image": identifier(1), "Mounts": []})
        with self.assertRaisesRegex(ValueError, "changed after planning"):
            self.cleaner.apply(plan)
        self.assertTrue((self.cleaner.releases / release(1)).exists())

    def test_retained_tag_change_between_plan_and_apply_refuses_deletion(self):
        plan = self.plan()
        self.docker.tags[self.current["site"]] = identifier(99)
        with self.assertRaisesRegex(ValueError, "mapping changed"):
            self.cleaner.apply(plan)
        self.assertTrue((self.cleaner.releases / release(1)).exists())

    def test_exclusive_lock_and_invalid_inherited_lock(self):
        with cleanup.deployment_lock(self.cleaner):
            with self.assertRaises(BlockingIOError):
                with cleanup.deployment_lock(self.cleaner):
                    pass
        with self.assertRaises(OSError):
            with cleanup.deployment_lock(self.cleaner, held=True):
                pass


class PublisherCleanupTest(unittest.TestCase):
    def run_publisher_tail(self, cleanup_status):
        publisher = (MODULE.parent / "publish-ip.sh").read_text()
        tail = publisher[publisher.rindex('write_tags "$site_tag" "$api_tag"'):]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / "archive.tar.gz"
            archive.touch()
            script = r'''
set -Eeuo pipefail
cleanup_status=$1
pointer=$2
tags_file=$3
release=$4
archive=$5
previous=$6
commit=verified
site_tag=site-current
api_tag=api-reused
old_site_image=dblog-site:site-previous
old_api_image=dblog-api:api-reused
write_tags() { printf '%s %s\n' "$1" "$2" > "$tags_file"; }
point_current() { ln -sfn "$1" "$pointer"; }
python3() { printf 'cleanup %s\n' "$*"; return "$cleanup_status"; }
stage() { printf 'stage %s\n' "$1"; }
trap 'printf rollback >&2; exit 99' ERR
'''
            result = subprocess.run(
                ["bash", "-c", script + tail, "publisher", str(cleanup_status),
                 str(root / "current"), str(root / "tags"), str(root / "release"),
                 str(archive), str(root / "previous")], capture_output=True, text=True)
            self.assertEqual(os.readlink(root / "current"), str(root / "release"))
            self.assertEqual((root / "tags").read_text().strip(), "site-current api-reused")
            self.assertFalse(archive.exists())
            self.assertNotIn("rollback", result.stderr)
            self.assertIn("--apply --lock-held --previous", result.stdout)
            self.assertIn("--current-api dblog-api:api-reused", result.stdout)
            return result

    def test_successful_cleanup_follows_verified_switch(self):
        result = self.run_publisher_tail(0)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("retain current and previous", result.stdout)

    def test_failed_cleanup_keeps_new_release_and_returns_error(self):
        result = self.run_publisher_tail(1)
        self.assertEqual(result.returncode, 1)
        self.assertIn("旧版本清理失败", result.stderr)


if __name__ == "__main__":
    unittest.main()
