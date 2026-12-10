import { execFileSync } from 'node:child_process';

const git = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** NUL-separated fields preserve tabs, Unicode and spaces in repository paths. */
export function parseRepositoryLog(raw) {
  const tokens = raw.split('\0');
  const commits = [];
  let current;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, '');
    if (token === 'REPORT') {
      current = { sha: tokens[++i], at: tokens[++i], title: tokens[++i], changes: [] };
      if (!/^[0-9a-f]{40}$/.test(current.sha) || !Number.isFinite(Date.parse(current.at))) {
        throw new Error('Invalid repository history');
      }
      commits.push(current);
    } else if (current && /^[AMDTU]|^[RC]\d{3}$/.test(token) && /^[A-Z]\d*$/.test(token)) {
      const from = tokens[++i];
      const to = /^[RC]/.test(token) ? tokens[++i] : from;
      if (!from || !to) throw new Error('Incomplete repository change');
      current.changes.push({ status: token, from, to });
    }
  }
  return commits;
}

const shanghaiDay = (at) => new Date(Date.parse(at) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
const safeTitle = (title) =>
  [...title]
    .map((char) => (char.codePointAt(0) < 32 || char.codePointAt(0) === 127 ? ' ' : char))
    .join('')
    .trim()
    .slice(0, 240);

export function repositoryActivities(commits, posts, shuoshuo) {
  // Only already-published metadata can appear here; no draft/private content.
  const paths = new Map([
    ...posts.map((p) => [
      p.filePath.replace(/^\//, ''),
      { metric: 'posts', id: p.id, title: p.title, href: `/post/${encodeURIComponent(p.id)}` },
    ]),
    ...shuoshuo.map((p) => [
      p.filePath.replace(/^\//, ''),
      { metric: 'shuoshuo', id: p.id, title: p.date + ' 说说', href: `/shuoshuo/${encodeURIComponent(p.id)}` },
    ]),
  ]);
  const events = [];
  const seen = new Set();
  const push = (entry) => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    events.push({ ...entry, precision: 'day', historical: false, title: safeTitle(entry.title) });
  };
  // git log is newest first. Follow paths backwards through pure renames.
  for (const commit of commits) {
    const date = shanghaiDay(commit.at);
    push({
      id: `repo:${commit.sha}`,
      metric: 'repo.committed',
      date,
      title: commit.title,
      href: `https://github.com/Marvel-L/Blog/commit/${commit.sha}`,
    });
    for (const change of commit.changes) {
      const content = paths.get(change.to);
      if (!content) continue;
      if (change.status.startsWith('R')) {
        paths.delete(change.to);
        paths.set(change.from, content);
        if (change.status === 'R100') continue;
      }
      if (change.status === 'D') continue;
      const action = change.status === 'A' || change.status.startsWith('C') ? 'created' : 'edited';
      push({
        id: `${content.metric}:${content.id}:${action}${action === 'edited' ? ':' + commit.sha : ''}`,
        metric: `${content.metric}.${action}`,
        date,
        title: content.title,
        href: content.href,
      });
    }
  }
  return events;
}

export function buildRepositoryActivity({ cwd, posts, shuoshuo }) {
  // A source archive is a supported build input. Explicitly report unavailable
  // history; a shallow checkout is also marked incomplete.
  try {
    git(cwd, ['rev-parse', '--git-dir']);
  } catch {
    return { version: 1, head: null, complete: false, reason: 'missing', entries: [] };
  }
  const shallow = git(cwd, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  const raw = git(cwd, [
    'log',
    '--diff-merges=off',
    '--format=REPORT%x00%H%x00%cI%x00%s%x00',
    '--name-status',
    '-z',
    '--find-renames=50%',
  ]);
  const commits = parseRepositoryLog(raw);
  return {
    version: 1,
    head: commits[0]?.sha ?? null,
    complete: !shallow,
    reason: shallow ? 'shallow' : '',
    entries: repositoryActivities(commits, posts, shuoshuo),
  };
}
