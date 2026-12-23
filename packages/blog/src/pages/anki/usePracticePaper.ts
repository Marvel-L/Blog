import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnkiCard } from './anki-api';
import { newMutationId } from './anki-api';
import { checkRunning } from './anki-ai-api';
import {
  completePracticeSession,
  createPracticeSession,
  fetchPracticeSession,
  fetchPracticeSessions,
  gradePracticeAnswer,
  savePracticeAnswer,
  type PracticeSession,
} from './anki-paper-api';

interface Draft {
  text: string;
  revision: number;
  conflict?: boolean;
}

export function usePracticePaper(userId: string) {
  const [paper, setPaper] = useState<PracticeSession | null>(null);
  const [error, setError] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [, renderDraft] = useState(0);
  const [grading, setGrading] = useState(false);
  const ref = useRef<PracticeSession | null>(null);
  const drafts = useRef<Record<string, Draft>>({});
  const alive = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saving = useRef<Promise<boolean> | null>(null);
  const gradingTask = useRef<Promise<boolean> | null>(null);
  const generation = useRef(0);
  const creation = useRef<{ scope: string; id: string } | null>(null);
  const storageKey = useCallback(
    (sessionId: string, itemId: string) => `anki:practice-answer:${userId}:${sessionId}:${itemId}`,
    [userId],
  );
  const fail = useCallback((cause: unknown) => {
    if (alive.current) setError(cause instanceof Error ? cause.message : '练习记录保存失败，请重试');
  }, []);
  const accept = useCallback((value: PracticeSession) => {
    const previous = ref.current;
    if (previous?.id === value.id && previous.status !== 'active' && value.status === 'active') return;
    // A status read can race an autosave; never roll back a newer answer.
    if (previous?.id === value.id && value.status === 'active') {
      value = {
        ...value,
        items: value.items.map((item) => {
          const old = previous.items.find((i) => i.id === item.id);
          if (!old || old.revision < item.revision) return item;
          if (old.revision > item.revision) return old;
          const latest = Date.parse(old.updatedAt) > Date.parse(item.updatedAt) ? old : item;
          const other = latest === old ? item : old;
          let check = latest.check;
          if (!check && !latest.gradingError) check = other.check;
          if (check && other.check?.id === check.id) {
            const rank = (status: string) => (status === 'queued' ? 0 : status === 'running' ? 1 : 2);
            if (rank(other.check.status) > rank(check.status)) check = other.check;
          }
          return {
            ...latest,
            completed: old.completed || item.completed,
            card: { ...latest.card, version: Math.max(old.card.version, item.card.version) },
            check,
          };
        }),
      };
    }
    ref.current = value;
    if (alive.current) setPaper(value);
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const initialize = useCallback(
    async (cards: AnkiCard[], scope: string, fresh: boolean, signal: AbortSignal) => {
      const token = ++generation.current;
      clearTimeout(timer.current);
      try {
        const list = fresh ? [] : await fetchPracticeSessions(scope, signal);
        const active = list.find((p) => p.status === 'active');
        if (!active && !cards.length) return null;
        if (!creation.current || creation.current.scope !== scope || fresh)
          creation.current = { scope, id: newMutationId() };
        let value = active
          ? await fetchPracticeSession(active.id, signal)
          : await createPracticeSession(
              creation.current.id,
              scope,
              cards.map((c) => c.id),
              fresh,
              signal,
            );
        // 活跃试卷保留了创建时的快照；关闭开关后不能从旧试卷恢复这些卡片。
        // 已提交试卷仍保留历史。无可练卡片时保留服务端草稿，等待以后重新开启。
        if (active && value.items.some((item) => item.card.dailyPracticeEnabled === false)) {
          if (!cards.length) {
            if (!alive.current || signal.aborted || token !== generation.current) return null;
            ref.current = null;
            setPaper(null);
            return null;
          }
          creation.current = { scope, id: newMutationId() };
          value = await createPracticeSession(
            creation.current.id,
            scope,
            cards.map((card) => card.id),
            true,
            signal,
          );
        }
        if (!alive.current || signal.aborted || token !== generation.current) return null;
        drafts.current = {};
        for (const item of value.items) {
          try {
            const raw = localStorage.getItem(storageKey(value.id, item.id));
            if (!raw) continue;
            const draft: unknown = JSON.parse(raw);
            if (
              !draft ||
              typeof draft !== 'object' ||
              !('text' in draft) ||
              typeof draft.text !== 'string' ||
              !('revision' in draft) ||
              typeof draft.revision !== 'number'
            )
              throw new Error('本地答案草稿格式无效');
            if (draft.text === item.answer) localStorage.removeItem(storageKey(value.id, item.id));
            else
              drafts.current[item.id] = {
                text: draft.text,
                revision: draft.revision,
                conflict: draft.revision !== item.revision,
              };
          } catch (cause) {
            fail(cause);
          }
        }
        accept(value);
        setSaveStatus(Object.keys(drafts.current).length ? '已恢复本地答案，请保存' : '答案自动保存');
        return value;
      } catch (cause) {
        if (!signal.aborted && token === generation.current) fail(cause);
        return null;
      }
    },
    [accept, fail, storageKey],
  );

  const flush = useCallback(
    async (itemId: string, completed = false): Promise<boolean> => {
      while (saving.current) {
        if (!(await saving.current)) return false;
        // The previous save may concern another card.
      }
      const currentPaper = ref.current;
      if (!currentPaper || currentPaper.status !== 'active') return !currentPaper;
      const sessionId = currentPaper.id;
      const token = generation.current;
      const operation = (async () => {
        try {
          for (;;) {
            const item = ref.current?.items.find((i) => i.id === itemId);
            if (!item || ref.current?.id !== sessionId) return false;
            const draft = drafts.current[itemId];
            if (draft?.conflict) throw new Error('其他窗口已更新答案，本地输入已保留；请核对后重新输入以保存。');
            const text = draft?.text ?? item.answer;
            if (text === item.answer && (!completed || item.completed)) {
              if (alive.current) setSaveStatus('答案已保存');
              return true;
            }
            if (alive.current) {
              setSaveStatus('正在保存答案…');
              setError('');
            }
            const value = await savePracticeAnswer(sessionId, item, text, completed);
            if (!alive.current || token !== generation.current) return false;
            accept(value);
            const latest = drafts.current[itemId];
            if (!latest || latest.text === text) {
              delete drafts.current[itemId];
              try {
                localStorage.removeItem(storageKey(sessionId, itemId));
              } catch (cause) {
                fail(cause);
              }
              renderDraft((v) => v + 1);
              setSaveStatus('答案已保存');
              return true;
            }
            latest.revision = value.items.find((i) => i.id === itemId)?.revision ?? item.revision;
            try {
              localStorage.setItem(storageKey(sessionId, itemId), JSON.stringify(latest));
            } catch (cause) {
              fail(cause);
            }
          }
        } catch (cause) {
          if (alive.current) setSaveStatus('保存失败，本地答案仍保留');
          fail(cause);
          return false;
        }
      })();
      saving.current = operation;
      const ok = await operation;
      if (saving.current === operation) saving.current = null;
      return ok;
    },
    [accept, fail, storageKey],
  );

  const setAnswer = (itemId: string, text: string) => {
    const currentPaper = ref.current;
    const item = currentPaper?.items.find((i) => i.id === itemId);
    if (!currentPaper || !item || currentPaper.status !== 'active') return;
    drafts.current[itemId] = { text, revision: item.revision };
    try {
      localStorage.setItem(storageKey(currentPaper.id, itemId), JSON.stringify(drafts.current[itemId]));
    } catch (cause) {
      fail(cause);
    }
    setSaveStatus('等待自动保存…');
    renderDraft((v) => v + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush(itemId);
    }, 600);
  };

  const grade = async (itemId?: string) => {
    const token = generation.current;
    // Finishing a paper must still submit it if a manual request is in flight.
    while (gradingTask.current) {
      if (itemId) return false;
      await gradingTask.current;
    }
    const current = ref.current;
    if (!current || !alive.current || token !== generation.current) return false;
    setGrading(true);
    const operation = (async () => {
      try {
        const items = itemId ? [itemId] : current.items.map((i) => i.id);
        if (current.status === 'active') for (const id of items) if (!(await flush(id))) return false;
        if (!alive.current || token !== generation.current) return false;
        const value = itemId
          ? await gradePracticeAnswer(current.id, itemId)
          : await completePracticeSession(current.id);
        if (!alive.current || token !== generation.current) return false;
        accept(value);
        setError('');
        return true;
      } catch (cause) {
        fail(cause);
        return false;
      } finally {
        if (alive.current) setGrading(false);
      }
    })();
    gradingTask.current = operation;
    const ok = await operation;
    if (gradingTask.current === operation) gradingTask.current = null;
    return ok;
  };

  useEffect(() => {
    if (!paper || (paper.status !== 'grading' && !paper.items.some((i) => checkRunning(i.check)))) return;
    const controller = new AbortController();
    const token = generation.current;
    const timer = setTimeout(() => {
      void fetchPracticeSession(paper.id, controller.signal)
        .then((value) => {
          if (!controller.signal.aborted && token === generation.current) accept(value);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) fail(cause);
        });
    }, 2500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [paper, accept, fail]);

  return {
    paper,
    error,
    saveStatus,
    grading,
    initialize,
    flush,
    grade,
    answerFor: (id: string) => drafts.current[id]?.text ?? ref.current?.items.find((i) => i.id === id)?.answer ?? '',
    setAnswer,
    reset: () => {
      generation.current++;
      ref.current = null;
      setPaper(null);
      setError('');
      clearTimeout(timer.current);
    },
  };
}
