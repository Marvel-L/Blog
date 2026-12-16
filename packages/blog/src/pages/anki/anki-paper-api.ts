import type { AnkiCard } from './anki-api';
import { AIRequestError, check, request, type AICheck, type AICheckList } from './anki-ai-api';

export interface PracticeAnswer {
  id: string;
  card: AnkiCard;
  position: number;
  answer: string;
  revision: number;
  completed: boolean;
  check?: AICheck;
  gradingError?: string;
  updatedAt: string;
}
export interface PaperResult {
  score: number | null;
  grade: string;
  total: number;
  graded: number;
  correct: number;
  partial: number;
  wrong: number;
  failed: number;
  distribution: Record<string, number>;
  items: PracticeAnswer[];
}
export interface PracticeSession {
  id: string;
  scope: string;
  date: string;
  status: 'active' | 'grading' | 'succeeded' | 'failed' | 'abandoned';
  items: PracticeAnswer[];
  result?: PaperResult;
  createdAt: string;
  submittedAt?: string;
  finishedAt?: string;
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
function invalid(): never {
  throw new AIRequestError('INVALID_RESPONSE', '练习记录响应无效，请刷新或检查后端版本', 200);
}
function answer(value: unknown): PracticeAnswer {
  if (
    !object(value) ||
    typeof value.id !== 'string' ||
    !object(value.card) ||
    typeof value.card.id !== 'string' ||
    typeof value.card.question !== 'string' ||
    typeof value.card.answer !== 'string' ||
    !Number.isInteger(value.card.version) ||
    typeof value.answer !== 'string' ||
    !Number.isInteger(value.revision) ||
    typeof value.completed !== 'boolean' ||
    !Number.isInteger(value.position)
  )
    invalid();
  return { ...value, check: value.check ? check(value.check, true) : undefined } as unknown as PracticeAnswer;
}
function session(value: unknown): PracticeSession {
  if (
    !object(value) ||
    typeof value.id !== 'string' ||
    typeof value.scope !== 'string' ||
    typeof value.date !== 'string' ||
    typeof value.createdAt !== 'string' ||
    !['active', 'grading', 'succeeded', 'failed', 'abandoned'].includes(String(value.status)) ||
    !Array.isArray(value.items)
  )
    invalid();
  const items = value.items.map(answer);
  if (value.result !== undefined) {
    const r = value.result;
    if (
      !object(r) ||
      !Array.isArray(r.items) ||
      !(r.score === null || (Number.isInteger(r.score) && Number(r.score) >= 0 && Number(r.score) <= 100)) ||
      !['total', 'graded', 'correct', 'partial', 'wrong', 'failed'].every((k) => Number.isInteger(r[k])) ||
      !object(r.distribution)
    )
      invalid();
    r.items = r.items.map(answer);
  }
  return { ...value, items } as unknown as PracticeSession;
}
async function read(path: string, init?: RequestInit) {
  const value = await request(path, init);
  return session(object(value) ? value.session : undefined);
}
export async function fetchPracticeSessions(scope = '', signal?: AbortSignal) {
  const value = await request(`/anki/practice-sessions${scope ? `?scope=${encodeURIComponent(scope)}` : ''}`, {
    signal,
  });
  if (!object(value) || !Array.isArray(value.sessions)) invalid();
  return value.sessions.map(session);
}
export const fetchPracticeSession = (id: string, signal?: AbortSignal) =>
  read(`/anki/practice-sessions/${encodeURIComponent(id)}`, { signal });
export const createPracticeSession = (
  id: string,
  scope: string,
  cardIds: string[],
  fresh: boolean,
  signal?: AbortSignal,
) => read('/anki/practice-sessions', { method: 'POST', body: JSON.stringify({ id, scope, cardIds, fresh }), signal });
export const savePracticeAnswer = (id: string, item: PracticeAnswer, text: string, completed: boolean) =>
  read(`/anki/practice-sessions/${encodeURIComponent(id)}/answers/${encodeURIComponent(item.id)}`, {
    method: 'PUT',
    body: JSON.stringify({ answer: text, revision: item.revision, completed }),
  });
export const gradePracticeAnswer = (id: string, answerId: string) =>
  read(`/anki/practice-sessions/${encodeURIComponent(id)}/answers/${encodeURIComponent(answerId)}/grade`, {
    method: 'POST',
  });
export const completePracticeSession = (id: string) =>
  read(`/anki/practice-sessions/${encodeURIComponent(id)}/complete`, { method: 'POST' });
export async function fetchPracticeChecks(cardId: string, cursor = '', signal?: AbortSignal): Promise<AICheckList> {
  const value = await request(
    `/anki/cards/${encodeURIComponent(cardId)}/practice-scores?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    { signal },
  );
  if (!object(value) || !Array.isArray(value.checks) || typeof value.nextCursor !== 'string') invalid();
  return { checks: value.checks.map((v) => check(v)), nextCursor: value.nextCursor };
}
