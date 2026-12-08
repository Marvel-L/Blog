import { describe, expect, it } from 'vitest';
import { LEGACY_DOCUMENT_ID, mergeLibraries, sameLibrary, toLibrary, validLibrary, type DraftLibrary } from './model';
import { copyDocument, newDocument } from './library';
import { applyImport, importHistoryKey, planImport, readImportHistory, recordImport, rollbackImport } from './imports';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('draft library compatibility and validation', () => {
  it('preserves the exact legacy markdown and comments with a stable document link', () => {
    const content = { version: 1 as const, markdown: '# 姓名\n', comments: [] };
    expect(toLibrary(content).documents[0]).toEqual({
      id: LEGACY_DOCUMENT_ID,
      title: '我的简历',
      content,
    });
    expect(toLibrary(content).documents[0].content).toBe(content);
    expect(toLibrary(null).documents).toEqual([]);
  });
  it('rejects duplicate document IDs, nested libraries and content exceeding total limits', () => {
    const doc = newDocument('项目主稿');
    const library: DraftLibrary = { version: 2, documents: [doc] };
    expect(validLibrary(library)).toBe(true);
    expect(validLibrary({ ...library, documents: [doc, doc] })).toBe(false);
    expect(validLibrary({ ...library, documents: [{ ...doc, content: library }] })).toBe(false);
    expect(validLibrary({ ...library, documents: [{ ...doc, kind: 'invalid' }] })).toBe(false);
    expect(validLibrary({ ...library, documents: [{ ...doc, title: '' }] })).toBe(false);
    expect(
      validLibrary({
        ...library,
        documents: Array.from({ length: 11 }, () => ({
          ...newDocument('项目'),
          content: { version: 1, markdown: '字'.repeat(100000) },
        })),
      }),
    ).toBe(false);
  });
  it('accepts historical categories while creating and copying drafts without them', () => {
    const content = { version: 1 as const, markdown: '<mark>历史内容</mark>', comments: [] };
    const doc = { ...newDocument('历史名称'), kind: 'interview' as const, content };
    const library: DraftLibrary = { version: 2, documents: [doc] };
    expect(validLibrary(library)).toBe(true);
    expect(toLibrary(library)).toBe(library);
    const copy = copyDocument(doc);
    expect(copy).not.toHaveProperty('kind');
    expect(copy.content).toBe(content);
    expect(copy.id).not.toBe(doc.id);
    expect(newDocument('自由定稿')).not.toHaveProperty('kind');
    expect(newDocument('自由定稿').content.markdown).toBe('');
  });
  it('keeps article IDs during import, skips identical content and only replaces explicitly selected older versions', () => {
    const doc = { ...newDocument('原稿'), updatedAt: '2026-12-08T10:00:00.000Z' };
    const before: DraftLibrary = { version: 2, documents: [doc] };
    expect(planImport(before, before)[0].status).toBe('same');
    expect(applyImport(before, planImport(before, before), {})).toEqual(before);
    const older = {
      ...doc,
      content: { version: 1 as const, markdown: '旧内容' },
      updatedAt: '2026-12-07T10:00:00.000Z',
    };
    const items = planImport(before, { version: 2, documents: [older] });
    expect(items[0].status).toBe('conflict');
    expect(() => applyImport(before, items, {})).toThrow('请先');
    expect(applyImport(before, items, { [doc.id]: 'keep' })).toEqual(before);
    const imported = applyImport(before, items, { [doc.id]: 'replace' });
    expect(imported.documents).toHaveLength(1);
    expect(imported.documents[0].id).toBe(doc.id);
    expect(imported.documents[0].content.markdown).toBe('旧内容');
    expect(imported.documents[0].updatedAt! > older.updatedAt).toBe(true);
    expect(planImport(before, { version: 2, documents: [{ ...older, updatedAt: doc.updatedAt }] })[0].status).toBe(
      'conflict',
    );
    expect(
      planImport(before, { version: 2, documents: [{ ...older, updatedAt: '2026-12-09T10:00:00.000Z' }] })[0].status,
    ).toBe('update');
  });
  it('compares jsonb property order semantically and merges edits to different article IDs', () => {
    const first = newDocument('甲'),
      second = newDocument('乙');
    const base: DraftLibrary = { version: 2, documents: [first, second] };
    const reordered: DraftLibrary = {
      documents: base.documents.map((doc) => ({
        updatedAt: doc.updatedAt,
        title: doc.title,
        id: doc.id,
        content: { markdown: doc.content.markdown, version: 1 },
      })),
      version: 2,
    };
    expect(sameLibrary(base, reordered)).toBe(true);
    const local = { ...base, documents: [{ ...first, title: '甲修改' }, second] };
    const remote = { ...base, documents: [first, { ...second, title: '乙修改' }] };
    expect(mergeLibraries(base, local, remote)?.documents.map((doc) => doc.title)).toEqual(['甲修改', '乙修改']);
    expect(
      mergeLibraries(base, local, { ...remote, documents: [{ ...first, title: '甲云端修改' }, remote.documents[1]] }),
    ).toBeNull();
    expect(
      mergeLibraries(
        base,
        local,
        { ...remote, documents: [{ ...first, title: '甲云端修改' }, remote.documents[1]] },
        true,
      )?.documents.map((doc) => doc.title),
    ).toEqual(['甲修改', '乙修改']);
    expect(
      mergeLibraries(base, { version: 2, documents: [second] }, remote)?.documents.map((doc) => doc.title),
    ).toEqual(['乙修改']);
    expect(mergeLibraries(base, local, { version: 2, documents: [second] })).toBeNull();
  });
  it('persists import checkpoints by account, undoes additions and updates, and retains unrelated edits', () => {
    const first = newDocument('甲'),
      second = newDocument('乙'),
      added = newDocument('丙');
    const before: DraftLibrary = { version: 2, documents: [first, second] };
    const after: DraftLibrary = { version: 2, documents: [{ ...first, title: '甲导入' }, second, added] };
    const history = recordImport('alice', '备份.json', before, after);
    expect(readImportHistory('alice')).toEqual(history);
    expect(readImportHistory('bob')).toEqual([]);
    const rollback = rollbackImport(
      {
        ...after,
        documents: after.documents.map((doc) => (doc.id === second.id ? { ...doc, title: '乙后续编辑' } : doc)),
      },
      history,
      history[0].id,
    );
    expect(rollback.documents.map((doc) => doc.title)).toEqual(['甲', '乙后续编辑']);
    const rollbackHistory = recordImport('alice', '回滚导入', after, rollback);
    expect(rollbackImport(rollback, rollbackHistory, rollbackHistory[0].id).documents.map((doc) => doc.title)).toEqual([
      '甲导入',
      '乙',
      '丙',
    ]);
  });
  it('does not create records for repeated imports and preserves existing checkpoints when storage fails', () => {
    const doc = newDocument('甲');
    const before: DraftLibrary = { version: 2, documents: [doc] };
    expect(recordImport('alice', '重复', before, before)).toEqual([]);
    const after = { ...before, documents: [{ ...doc, title: '更新' }] };
    recordImport('alice', '第一次', before, after);
    const original = localStorage.getItem(importHistoryKey('alice'));
    const storage = localStorage instanceof Storage ? Storage.prototype : localStorage;
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => recordImport('alice', '第二次', after, before)).toThrow('本次导入未执行');
    expect(localStorage.getItem(importHistoryKey('alice'))).toBe(original);
  });
  it('requires a choice for legacy backups without timestamp metadata and rejects invalid timestamps', () => {
    const doc = newDocument('文章');
    const { updatedAt: _stamp, ...legacy } = doc;
    const current: DraftLibrary = { version: 2, documents: [doc] };
    expect(validLibrary({ version: 2, documents: [legacy] })).toBe(true);
    expect(planImport(current, { version: 2, documents: [{ ...legacy, title: '旧备份' }] })[0].status).toBe('conflict');
    for (const updatedAt of [null, '', '2026-02-30T10:00:00.000Z', '2026-12-08', 123])
      expect(validLibrary({ ...current, documents: [{ ...doc, updatedAt }] })).toBe(false);
  });
  it('rolls back multiple imports to the selected checkpoint without losing unrelated later edits', () => {
    const first = newDocument('甲'),
      other = newDocument('乙'),
      added = newDocument('丙');
    const before: DraftLibrary = { version: 2, documents: [first, other] };
    const imported: DraftLibrary = { version: 2, documents: [{ ...first, title: '甲第一次导入' }, other, added] };
    const original = recordImport('alice', '第一次', before, imported)[0];
    const later: DraftLibrary = {
      version: 2,
      documents: [imported.documents[0], other, { ...added, title: '丙第二次导入' }],
    };
    const history = recordImport('alice', '第二次', imported, later);
    const current = {
      ...later,
      documents: later.documents.map((doc) => (doc.id === other.id ? { ...doc, title: '乙后续编辑' } : doc)),
    };
    expect(rollbackImport(current, history, original.id).documents.map((doc) => doc.title)).toEqual([
      '甲',
      '乙后续编辑',
    ]);
  });
});
