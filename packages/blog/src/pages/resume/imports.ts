import {
  sameDocument,
  validLibrary,
  validPackageName,
  validTimestamp,
  type DraftDocument,
  type DraftLibrary,
} from './model';

export type ImportStatus = 'new' | 'update' | 'same' | 'conflict';
export interface ImportItem {
  incoming: DraftDocument;
  current?: DraftDocument;
  status: ImportStatus;
}
export function planImport(current: DraftLibrary, incoming: DraftLibrary): ImportItem[] {
  return incoming.documents.map((doc) => {
    const previous = current.documents.find((item) => item.id === doc.id);
    // Importing an older, ungrouped backup updates the text, not its current location.
    if (!incoming.packages && !doc.packageName && previous?.packageName)
      doc = { ...doc, packageName: previous.packageName };
    const status: ImportStatus = !previous
      ? 'new'
      : sameDocument(previous, doc)
        ? 'same'
        : previous.updatedAt && doc.updatedAt && doc.updatedAt > previous.updatedAt
          ? 'update'
          : 'conflict';
    return { incoming: doc, current: previous, status };
  });
}
export function applyImport(
  current: DraftLibrary,
  items: ImportItem[],
  choices: Record<string, 'keep' | 'replace'>,
  incomingPackages: string[] = [],
): DraftLibrary {
  const documents = new Map(current.documents.map((doc) => [doc.id, doc]));
  for (const item of items) {
    if (item.status === 'same' || (item.status === 'conflict' && choices[item.incoming.id] === 'keep')) continue;
    if (item.status === 'conflict' && choices[item.incoming.id] !== 'replace')
      throw new Error('请先为有版本差异的文章选择保留当前版本或使用导入版本。');
    // An explicitly selected older backup becomes a new edit, preserving its article ID.
    documents.set(
      item.incoming.id,
      item.status === 'conflict' ? { ...item.incoming, updatedAt: new Date().toISOString() } : item.incoming,
    );
  }
  const packages = [...new Set([...(current.packages ?? []), ...incomingPackages])];
  const next: DraftLibrary = {
    ...current,
    documents: [...documents.values()],
    ...(packages.length ? { packages } : {}),
  };
  if (!validLibrary(next)) throw new Error('导入后的文章、Package 数量或正文大小超过限制，请分批整理。');
  return next;
}

export interface ImportChange {
  id: string;
  before: DraftDocument | null;
  after: DraftDocument | null;
}
export interface ImportRecord {
  id: string;
  createdAt: string;
  label: string;
  changes: ImportChange[];
  /** Directory-only differences are reversible even for backups of empty directories. */
  packageChanges?: { added: string[]; removed: string[] };
}
export const importHistoryKey = (user: string) => `dblog-resume-import-history-v1:${user}`;
export const MAX_IMPORT_HISTORY = 20;
const MAX_HISTORY_BYTES = 3 * 1024 * 1024;

export function readImportHistory(user: string): ImportRecord[] {
  const raw = localStorage.getItem(importHistoryKey(user));
  if (!raw) return [];
  const records = JSON.parse(raw);
  if (
    !Array.isArray(records) ||
    records.length > MAX_IMPORT_HISTORY ||
    !records.every(
      (record) =>
        record &&
        typeof record.id === 'string' &&
        validTimestamp(record.createdAt) &&
        typeof record.label === 'string' &&
        Array.isArray(record.changes) &&
        (!record.packageChanges ||
          [record.packageChanges.added, record.packageChanges.removed].every(
            (names) => Array.isArray(names) && names.every(validPackageName),
          )) &&
        (record.changes.length > 0 || record.packageChanges?.added.length || record.packageChanges?.removed.length) &&
        record.changes.every(
          (change: ImportChange) =>
            change &&
            typeof change.id === 'string' &&
            (change.before !== null || change.after !== null) &&
            [change.before, change.after].every(
              (doc) =>
                doc === null ||
                (!!doc &&
                  doc.id === change.id &&
                  validLibrary({ version: 2, documents: [doc], packages: doc.packageName ? [doc.packageName] : [] })),
            ),
        ),
    )
  ) {
    throw new Error('导入历史无法读取，已保留原记录。');
  }
  return records;
}

/** Persist the undo record before changing any article; quota failures abort the import. */
export function recordImport(user: string, label: string, before: DraftLibrary, after: DraftLibrary): ImportRecord[] {
  const previous = new Map(before.documents.map((doc) => [doc.id, doc]));
  const next = new Map(after.documents.map((doc) => [doc.id, doc]));
  const changes = [...new Set([...previous.keys(), ...next.keys()])].flatMap((id) =>
    sameDocument(previous.get(id), next.get(id))
      ? []
      : [{ id, before: previous.get(id) ?? null, after: next.get(id) ?? null }],
  );
  const history = readImportHistory(user);
  const added = (after.packages ?? []).filter((name) => !before.packages?.includes(name));
  const removed = (before.packages ?? []).filter((name) => !after.packages?.includes(name));
  const packageChanges = added.length || removed.length ? { packageChanges: { added, removed } } : {};
  if (!changes.length && !added.length && !removed.length) return history;
  const records = [
    { id: crypto.randomUUID(), createdAt: new Date().toISOString(), label, changes, ...packageChanges },
    ...history,
  ].slice(0, MAX_IMPORT_HISTORY);
  while (new TextEncoder().encode(JSON.stringify(records)).byteLength > MAX_HISTORY_BYTES && records.length > 1)
    records.pop();
  if (new TextEncoder().encode(JSON.stringify(records)).byteLength > MAX_HISTORY_BYTES)
    throw new Error('本次改动过大，无法保存回滚记录，请分批导入。');
  try {
    localStorage.setItem(importHistoryKey(user), JSON.stringify(records));
  } catch {
    throw new Error('浏览器无法保存回滚记录，本次导入未执行。请释放浏览器存储空间后重试。');
  }
  return records;
}

/** Undo only this import's articles; preserve edits to all other articles. */
export function rollbackImport(current: DraftLibrary, history: ImportRecord[], recordId: string): DraftLibrary {
  const index = history.findIndex((record) => record.id === recordId);
  if (index < 0) throw new Error('导入记录已不存在，请重新打开导入历史。');
  const documents = new Map(current.documents.map((doc) => [doc.id, doc]));
  // Restore the selected checkpoint and every subsequent import/rollback in reverse order.
  const packages = new Set(current.packages);
  for (const record of history.slice(0, index + 1)) {
    for (const name of record.packageChanges?.added ?? []) packages.delete(name);
    for (const name of record.packageChanges?.removed ?? []) packages.add(name);
    for (const change of record.changes) {
      if (change.before) documents.set(change.id, { ...change.before, updatedAt: new Date().toISOString() });
      else documents.delete(change.id);
    }
  }
  // A later, unrelated article may now live in a directory created by this import.
  for (const doc of documents.values()) if (doc.packageName) packages.add(doc.packageName);
  const next: DraftLibrary = {
    version: 2,
    documents: [...documents.values()],
    ...(packages.size ? { packages: [...packages] } : {}),
  };
  if (!validLibrary(next)) throw new Error('恢复后超过文章、Package 数量或正文大小限制，请先整理文章。');
  return next;
}
