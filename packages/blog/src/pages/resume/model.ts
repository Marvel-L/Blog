import type { CloudUser } from '@/cloud/api';

export const MAX_MARKDOWN = 100000;
export const MAX_COMMENTS = 100;
export const MAX_COMMENT_BODY = 2000;
export const MAX_COMMENT_QUOTE = 1000;
export const COMMENT_ATTR = 'data-resume-comments';
export const commentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function commentIds(raw: string | null): string[] {
  return [...new Set((raw ?? '').split(/\s+/).filter((id) => commentIdPattern.test(id)))].slice(0, MAX_COMMENTS);
}
export interface ResumeComment {
  id: string;
  quote: string;
  body: string;
  createdAt: string;
}
export interface ResumeState {
  version: 1;
  markdown: string;
  comments?: ResumeComment[];
}
export const MAX_DOCUMENTS = 50;
export const MAX_PACKAGES = 100;
export const MAX_PACKAGE_NAME = 60;
export const MAX_LIBRARY_MARKDOWN = 1000000;
export interface DraftDocument {
  id: string;
  title: string;
  /** Read old snapshots without changing their saved mutation receipts. New documents omit this field. */
  kind?: 'resume' | 'interview' | 'notes';
  content: ResumeState;
  updatedAt?: string;
  /** Exact name of the containing Package. Omitted for articles in the root. */
  packageName?: string;
}
export interface DraftLibrary {
  version: 2;
  documents: DraftDocument[];
  /** User-created, single-level directories, including empty ones. Legacy libraries omit this list. */
  packages?: string[];
}
export type StoredResume = ResumeState | DraftLibrary;
export interface ResumeSnapshot<T = ResumeState> {
  state: T | null;
  revision: number;
  updatedAt: string | null;
}
export interface ResumeResponse<T = ResumeState> {
  user: CloudUser;
  resume: ResumeSnapshot<T>;
}
export const emptyResume = (): ResumeState => ({ version: 1, markdown: '' });
export const LEGACY_DOCUMENT_ID = '00000000-0000-4000-8000-000000000019';

/** Keep the original resume and its comment anchors intact; never seed private content. */
export function toLibrary(state: StoredResume | null): DraftLibrary {
  if (!state) return { version: 2, documents: [] };
  if (state.version === 2) return state;
  return {
    version: 2,
    documents: [{ id: LEGACY_DOCUMENT_ID, title: '我的简历', content: state }],
  };
}

function validText(value: unknown, max: number, empty = false): value is string {
  return (
    typeof value === 'string' &&
    [...value].length <= max &&
    (empty || value.trim().length > 0) &&
    [...value].every((char) => {
      const code = char.codePointAt(0)!;
      return (code >= 32 && (code < 127 || code > 159)) || char === '\n' || char === '\r' || char === '\t';
    })
  );
}

export function validResumeState(value: unknown): value is ResumeState {
  if (!value || typeof value !== 'object') return false;
  const state = value as ResumeState;
  const ids = new Set<string>();
  return (
    Object.keys(state).every((key) => ['version', 'markdown', 'comments'].includes(key)) &&
    state.version === 1 &&
    validText(state.markdown, MAX_MARKDOWN, true) &&
    (state.comments === undefined ||
      (Array.isArray(state.comments) &&
        state.comments.length <= MAX_COMMENTS &&
        state.comments.every((comment) => {
          if (
            !comment ||
            Object.keys(comment).sort().join(',') !== 'body,createdAt,id,quote' ||
            typeof comment.id !== 'string' ||
            !commentIdPattern.test(comment.id) ||
            ids.has(comment.id) ||
            !validText(comment.body, MAX_COMMENT_BODY) ||
            !validText(comment.quote, MAX_COMMENT_QUOTE) ||
            typeof comment.createdAt !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(comment.createdAt) ||
            !Number.isFinite(Date.parse(comment.createdAt)) ||
            new Date(comment.createdAt).toISOString() !== comment.createdAt
          )
            return false;
          ids.add(comment.id);
          return true;
        })))
  );
}

export function sameResume(a: ResumeState, b: ResumeState): boolean {
  const left = a.comments ?? [];
  const right = b.comments ?? [];
  return (
    a.markdown === b.markdown &&
    left.length === right.length &&
    left.every((comment, i) =>
      ['id', 'quote', 'body', 'createdAt'].every(
        (key) => comment[key as keyof ResumeComment] === right[i][key as keyof ResumeComment],
      ),
    )
  );
}

export function validTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

export function validPackageName(name: unknown): name is string {
  return validText(name, MAX_PACKAGE_NAME) && name === name.trim() && !/[\r\n\t]/.test(name);
}

export function validLibrary(value: unknown): value is DraftLibrary {
  if (!value || typeof value !== 'object') return false;
  const library = value as DraftLibrary;
  const ids = new Set<string>();
  const packages = new Set<string>();
  if (library.packages !== undefined) {
    if (!Array.isArray(library.packages) || library.packages.length > MAX_PACKAGES) return false;
    for (const name of library.packages) {
      if (!validPackageName(name) || packages.has(name)) return false;
      packages.add(name);
    }
  }
  let total = 0;
  return (
    Object.keys(library).every((key) => ['documents', 'version', 'packages'].includes(key)) &&
    library.version === 2 &&
    Array.isArray(library.documents) &&
    library.documents.length <= MAX_DOCUMENTS &&
    library.documents.every((doc) => {
      if (
        !doc ||
        !Object.keys(doc).every((key) =>
          ['content', 'id', 'kind', 'title', 'updatedAt', 'packageName'].includes(key),
        ) ||
        (doc.packageName !== undefined && !packages.has(doc.packageName)) ||
        typeof doc.id !== 'string' ||
        !commentIdPattern.test(doc.id) ||
        ids.has(doc.id) ||
        !validText(doc.title, 120) ||
        (Object.hasOwn(doc, 'kind') && !['resume', 'interview', 'notes'].includes(doc.kind!)) ||
        (Object.hasOwn(doc, 'updatedAt') && !validTimestamp(doc.updatedAt)) ||
        !validResumeState(doc.content)
      )
        return false;
      ids.add(doc.id);
      total += [...doc.content.markdown].length;
      return total <= MAX_LIBRARY_MARKDOWN;
    }) &&
    new TextEncoder().encode(JSON.stringify(library)).byteLength <= 8 * 1024 * 1024 - 8192
  );
}
export function validStoredResume(value: unknown): value is StoredResume {
  return validResumeState(value) || validLibrary(value);
}
export function sameLibrary(a: DraftLibrary, b: DraftLibrary): boolean {
  return (
    (a.packages?.length ?? 0) === (b.packages?.length ?? 0) &&
    (a.packages ?? []).every((name, i) => name === b.packages?.[i]) &&
    a.documents.length === b.documents.length &&
    a.documents.every((doc, i) => sameDocument(doc, b.documents[i]) && doc.updatedAt === b.documents[i].updatedAt)
  );
}

/** Compare the article itself, independently of timestamps and JSON property order. */
export function sameDocument(a: DraftDocument | undefined | null, b: DraftDocument | undefined | null): boolean {
  if (!a || !b) return !a && !b;
  return a.packageName === b.packageName && sameArticleContent(a, b);
}

function sameArticleContent(a: DraftDocument, b: DraftDocument): boolean {
  return a.id === b.id && a.title === b.title && a.kind === b.kind && sameResume(a.content, b.content);
}

/** A move is metadata-only: do not change the article ID, timestamp or content. */
export function inPackage(doc: DraftDocument, name?: string): DraftDocument {
  if (doc.packageName === name) return doc;
  const next = { ...doc };
  if (name) next.packageName = name;
  else delete next.packageName;
  return next;
}

/** Only overlapping edits to the same article require a choice. */
export function mergeLibraries(
  base: DraftLibrary,
  local: DraftLibrary,
  remote: DraftLibrary,
  preferLocal = false,
): DraftLibrary | null {
  const previous = new Map(base.documents.map((doc) => [doc.id, doc]));
  const mine = new Map(local.documents.map((doc) => [doc.id, doc]));
  const theirs = new Map(remote.documents.map((doc) => [doc.id, doc]));
  const ids = new Set([...theirs.keys(), ...mine.keys(), ...previous.keys()]);
  const documents: DraftDocument[] = [];
  for (const id of ids) {
    const before = previous.get(id),
      left = mine.get(id),
      right = theirs.get(id);
    let chosen: DraftDocument | undefined;
    if (sameDocument(left, before)) chosen = right;
    else if (sameDocument(right, before)) chosen = left;
    else if (sameDocument(left, right)) chosen = (left?.updatedAt ?? '') > (right?.updatedAt ?? '') ? left : right;
    else if (left && right && before) {
      // A device can file an article while another edits its text. Resolve each dimension independently.
      const content = sameArticleContent(left, before)
        ? right
        : sameArticleContent(right, before) || sameArticleContent(left, right) || preferLocal
          ? left
          : null;
      if (
        !content ||
        (left.packageName !== right.packageName &&
          left.packageName !== before.packageName &&
          right.packageName !== before.packageName &&
          !preferLocal)
      )
        return null;
      chosen = inPackage(content, left.packageName === before.packageName ? right.packageName : left.packageName);
    } else if (preferLocal) chosen = left;
    else return null;
    if (chosen) documents.push(chosen);
  }
  const packages = [...new Set([...(remote.packages ?? []), ...(local.packages ?? [])])].filter(
    (name) =>
      !base.packages?.includes(name) ||
      (local.packages?.includes(name) && remote.packages?.includes(name)) ||
      documents.some((doc) => doc.packageName === name),
  );
  const merged: DraftLibrary = { version: 2, documents, ...(packages.length ? { packages } : {}) };
  return validLibrary(merged) ? merged : null;
}
export function validateResume<T = ResumeState>(data: ResumeResponse<T>): ResumeResponse<T> {
  const value = data?.resume;
  if (
    !data?.user?.id ||
    !value ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    (value.revision === 0
      ? value.state !== null || value.updatedAt !== null
      : !validStoredResume(value.state) || !value.updatedAt || !Number.isFinite(Date.parse(value.updatedAt)))
  ) {
    throw new Error('定稿数据格式异常，请重新加载');
  }
  return data;
}
