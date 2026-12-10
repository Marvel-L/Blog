// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildRepositoryActivity, parseRepositoryLog, repositoryActivities } from './repository-activity.mjs';

const sha = (n) => String(n).padStart(40, '0');
const posts = [{ id: 'one', title: '公开文章', filePath: '/posts/new name.md' }];
const commit = (n, changes) => ({ sha: sha(n), at: '2026-12-09T16:01:00Z', title: '提交', changes });

describe('repository report activity', () => {
  it('preserves Unicode and tab-containing paths and uses Shanghai dates', () => {
    const raw = ['REPORT', sha(1), '2026-12-09T16:01:00Z', '提交', '', '\nA', 'posts/中文\t名称.md', ''].join('\0');
    const commits = parseRepositoryLog(raw);
    expect(commits[0].changes[0].to).toBe('posts/中文\t名称.md');
    const result = repositoryActivities(commits, [{ id: 'one', title: '文章', filePath: '/posts/中文\t名称.md' }], []);
    expect(result.map((entry) => entry.metric)).toEqual(['repo.committed', 'posts.created']);
    expect(result.every((entry) => entry.date === '2026-12-10')).toBe(true);
  });
  it('follows pure renames without counting an edit and excludes private paths', () => {
    const result = repositoryActivities(
      [
        commit(3, [{ status: 'R100', from: 'posts/old.md', to: 'posts/new name.md' }]),
        commit(2, [
          { status: 'M', from: 'posts/old.md', to: 'posts/old.md' },
          { status: 'A', from: 'posts/private.md', to: 'posts/private.md' },
        ]),
        commit(1, [{ status: 'A', from: 'posts/old.md', to: 'posts/old.md' }]),
      ],
      posts,
      [],
    );
    expect(result.filter((entry) => entry.metric === 'posts.edited')).toHaveLength(1);
    expect(result.filter((entry) => entry.metric === 'posts.created')).toHaveLength(1);
    expect(result.some((entry) => entry.href.includes('private'))).toBe(false);
    expect(result.filter((entry) => entry.metric === 'repo.committed')).toHaveLength(3);
  });
  it('marks source archives without Git history as unavailable', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'report-archive-'));
    try {
      expect(buildRepositoryActivity({ cwd, posts: [], shuoshuo: [] })).toMatchObject({
        complete: false,
        reason: 'missing',
        entries: [],
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it('reads real committed history and ignores an uncommitted file edit', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'report-git-'));
    const git = (...args) =>
      execFileSync('git', args, {
        cwd,
        stdio: 'pipe',
        env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-09T16:01:00Z', GIT_COMMITTER_DATE: '2026-12-09T16:01:00Z' },
      });
    try {
      git('init');
      git('config', 'user.name', 'Report Test');
      git('config', 'user.email', 'report@example.com');
      writeFileSync(path.join(cwd, 'post.md'), 'first');
      git('add', '.');
      git('commit', '-m', '新增文章');
      writeFileSync(path.join(cwd, 'post.md'), 'uncommitted');
      const result = buildRepositoryActivity({
        cwd,
        posts: [{ id: 'one', title: '文章', filePath: '/post.md' }],
        shuoshuo: [],
      });
      expect(result.complete).toBe(true);
      expect(result.entries.filter((entry) => entry.metric === 'posts.created')).toHaveLength(1);
      expect(result.entries.some((entry) => entry.metric === 'posts.edited')).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it('rejects malformed commit metadata', () => {
    expect(() => parseRepositoryLog('REPORT\0invalid\0date\0title\0')).toThrow('Invalid repository history');
  });
});
