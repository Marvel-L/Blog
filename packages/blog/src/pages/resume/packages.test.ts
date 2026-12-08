import { describe, expect, it } from 'vitest';
import { inPackage, mergeLibraries, sameLibrary, validLibrary, type DraftLibrary } from './model';
import { newDocument } from './library';
import { applyImport, planImport, recordImport, rollbackImport, readImportHistory, importHistoryKey } from './imports';

describe('private draft Packages', () => {
  const doc = newDocument('原稿');
  const base: DraftLibrary = { version: 2, documents: [doc] };
  const filed: DraftLibrary = { ...base, packages: ['面试', '空目录'], documents: [inPackage(doc, '面试')] };
  it('validates directory references, names and unique, bounded directories without changing legacy data', () => {
    expect(validLibrary(base)).toBe(true);
    expect(validLibrary(filed)).toBe(true);
    for (const packages of [
      null,
      ['不存在'],
      ['面试', '面试'],
      ['面试', ' '],
      ['面试', 'A\nB'],
      ['面试', 'x'.repeat(61)],
      Array.from({ length: 101 }, (_, i) => String(i)),
    ])
      expect(validLibrary({ ...filed, packages })).toBe(false);
    expect(sameLibrary(base, { ...base, packages: ['空'] })).toBe(false);
    expect(inPackage(filed.documents[0])).toEqual(doc);
  });
  it('merges independent moves and body edits but detects incompatible moves', () => {
    const edited = { ...doc, title: '新版正文' };
    expect(mergeLibraries(base, filed, { ...base, documents: [edited], packages: ['其他'] })).toEqual({
      version: 2,
      documents: [inPackage(edited, '面试')],
      packages: ['其他', '面试', '空目录'],
    });
    const competing = { ...base, documents: [inPackage(doc, '其他')], packages: ['其他'] };
    expect(mergeLibraries(base, filed, competing)).toBeNull();
    expect(mergeLibraries(base, filed, competing, true)?.documents).toEqual(filed.documents);
  });
  it('roundtrips backups with empty folders and restores directory changes without removing unrelated work', () => {
    const empty: DraftLibrary = { version: 2, documents: [] };
    const imported = applyImport(empty, planImport(empty, filed), {}, filed.packages);
    expect(imported).toEqual(filed);
    try {
      const history = recordImport('package-test', '完整备份', empty, imported);
      expect(readImportHistory('package-test')).toEqual(history);
      const other = inPackage(newDocument('之后新建'), '面试');
      expect(rollbackImport({ ...filed, documents: [...filed.documents, other] }, history, history[0].id)).toEqual({
        version: 2,
        documents: [other],
        packages: ['面试'],
      });
      const legacy = { ...doc, title: '旧备份', updatedAt: '2020-01-01T00:00:00.000Z' };
      expect(
        applyImport(filed, planImport(filed, { ...base, documents: [legacy] }), { [doc.id]: 'replace' }).documents[0]
          .packageName,
      ).toBe('面试');
    } finally {
      localStorage.removeItem(importHistoryKey('package-test'));
    }
  });
});
