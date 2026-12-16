import { useEffect, useRef, useState } from 'react';
import { AnkiMarkdown } from './AnkiMarkdown';
import { AnkiAnswerResult } from './AnkiPaperResult';
import { checkRunning, fetchAICheck, formatAICopy, type AICheck } from './anki-ai-api';
import { fetchPracticeChecks } from './anki-paper-api';

export function AnkiPracticeScoreHistory({ cardId }: { cardId: string }) {
  const [checks, setChecks] = useState<AICheck[]>([]);
  const [selected, setSelected] = useState<AICheck | null>(null);
  const [cursor, setCursor] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [more, setMore] = useState('');
  const [loading, setLoading] = useState(true);
  const [copy, setCopy] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void fetchPracticeChecks(cardId, more, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setChecks((previous) =>
          more ? [...new Map([...previous, ...list.checks].map((c) => [c.id, c])).values()] : list.checks,
        );
        setCursor(list.nextCursor);
        setSelected((previous) => previous ?? list.checks[0] ?? null);
        setError('');
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '评分历史加载失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [cardId, more, refresh]);
  const selectedId = selected?.id;
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setCopy('');
    void fetchAICheck(selectedId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSelected(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '评分详情加载失败');
      });
    return () => controller.abort();
  }, [selectedId, refresh]);
  useEffect(() => {
    if (!selected || !checkRunning(selected)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchAICheck(selected.id, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return;
          setSelected(value);
          setChecks((previous) => previous.map((c) => (c.id === value.id ? value : c)));
        })
        .catch((cause) => {
          if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '状态查询失败，请刷新记录');
        });
    }, 2500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selected]);
  const copyResult = async () => {
    if (!selected) return;
    const content = formatAICopy(selected);
    try {
      await navigator.clipboard.writeText(content);
      if (mounted.current) setCopy('已复制本次作答与评分');
    } catch {
      if (mounted.current) setCopy(content);
    }
  };
  return (
    <section aria-label="复习评分记录">
      <div className="anki-ai-actions">
        <button
          type="button"
          className="anki-ai-link"
          onClick={() => {
            setMore('');
            setRefresh((v) => v + 1);
          }}
        >
          刷新评分记录
        </button>
      </div>
      {error && (
        <p role="alert" className="anki-ai-error">
          {error}
        </p>
      )}
      {loading && <p role="status">正在读取评分记录…</p>}
      {!loading && !error && !checks.length && (
        <p>暂无复习评分记录。在今日练习输入答案后可逐题评分，完成时自动评分全部题目。</p>
      )}
      <div className="anki-ai-history-layout">
        <div className="anki-ai-history-list" aria-label="复习评分记录选择">
          {checks.map((c) => (
            <button
              type="button"
              key={c.id}
              className="anki-rating-button"
              aria-pressed={selected?.id === c.id}
              onClick={() => setSelected(c)}
            >
              <span>
                {c.score != null
                  ? `${c.grade} · ${c.score}/100 · ${c.verdict}`
                  : checkRunning(c)
                    ? '评分中…'
                    : '评分失败'}
              </span>
              <small>
                {new Date(c.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} · 答案版本{' '}
                {c.answerRevision}
              </small>
            </button>
          ))}
          {cursor && (
            <button type="button" className="anki-rating-button" disabled={loading} onClick={() => setMore(cursor)}>
              加载更多评分
            </button>
          )}
        </div>
        {selected?.questionSnapshot !== undefined && (
          <article className="anki-ai-detail">
            <h3>本次题目</h3>
            <AnkiMarkdown content={selected.questionSnapshot} />
            <h3>我的答案</h3>
            <AnkiMarkdown content={selected.learnerAnswerSnapshot || '（未作答）'} />
            <AnkiAnswerResult value={selected} />
            <details>
              <summary>当时的参考答案</summary>
              <AnkiMarkdown content={selected.answerSnapshot ?? ''} />
            </details>
            {selected.diagnostic && (
              <details>
                <summary>评分失败详情</summary>
                <p>{selected.diagnostic.detail}</p>
                <pre>{selected.diagnostic.responseBody}</pre>
              </details>
            )}
            <button type="button" className="anki-rating-button" onClick={() => void copyResult()}>
              复制作答与评分
            </button>
            {copy &&
              (copy === '已复制本次作答与评分' ? (
                <p role="status">{copy}</p>
              ) : (
                <textarea aria-label="手动复制作答与评分" readOnly value={copy} rows={8} className="w-full" />
              ))}
          </article>
        )}
      </div>
    </section>
  );
}
