import { useEffect, useState } from 'react';
import { AnkiMarkdown } from './AnkiMarkdown';
import { aiErrorMessage, checkRunning, type AICheck } from './anki-ai-api';
import { fetchPracticeSession, fetchPracticeSessions, type PracticeSession } from './anki-paper-api';

export function AnkiAnswerResult({ value }: { value: AICheck }) {
  if (checkRunning(value))
    return (
      <p role="status" className="anki-ai-notice">
        AI 正在评分，切到下一题后仍会继续。可在卡片库的「复习评分记录」查看。
      </p>
    );
  if (value.status !== 'succeeded' || !value.result)
    return (
      <p role="status" className="anki-ai-error">
        {aiErrorMessage(value.errorCode)}
      </p>
    );
  return (
    <section className="anki-answer-result" aria-label="本题 AI 评分">
      <div className="anki-ai-result-head">
        <strong className="anki-ai-score">
          {value.grade} · {value.score}/100
        </strong>
        <span>{value.verdict}</span>
      </div>
      <AnkiMarkdown content={value.result.summary} />
      {value.result.issues.length > 0 && (
        <div>
          <h4>错误与遗漏</h4>
          {value.result.issues.map((text, i) => (
            <AnkiMarkdown key={i} content={text} />
          ))}
        </div>
      )}
      <details>
        <summary>查看完整评价与修正版答案</summary>
        {value.result.strengths.map((text, i) => (
          <AnkiMarkdown key={`s${i}`} content={text} />
        ))}
        {value.result.suggestions.map((text, i) => (
          <AnkiMarkdown key={`a${i}`} content={text} />
        ))}
      </details>
    </section>
  );
}

export function AnkiPaperResult({ paper }: { paper: PracticeSession }) {
  const result = paper.result;
  return (
    <section className="anki-paper-result" aria-label="全量评分结果">
      <div className="anki-paper-heading">
        <strong>本轮卷面评分</strong>
        <span>{paper.date}</span>
        {result?.score != null && (
          <strong className="anki-ai-score">
            {result.grade} · {result.score}/100
          </strong>
        )}
      </div>
      {paper.status === 'grading' && (
        <p role="status">
          正在逐题评分 · 已完成 {paper.items.filter((i) => i.check?.status === 'succeeded').length}/{paper.items.length}
          。关闭页面后继续生成，结果保存在今日练习。
        </p>
      )}
      {paper.status === 'active' && <p role="status">本轮尚未提交全部答案。</p>}
      {result && (
        <p>
          共 {result.total} 题 · 正确 {result.correct} · 部分正确 {result.partial} · 错误 {result.wrong}
          {result.failed > 0 && ` · ${result.failed} 题评分失败，暂不计算总分`}
        </p>
      )}
      {result && (
        <p className="anki-ai-subtitle">S≥90 · A≥80 · B≥70 · C≥60 · D&lt;60；总分为每题得分的平均分，每题等权。</p>
      )}
      {paper.items.map((item, i) => (
        <details className="anki-paper-item" key={item.id}>
          <summary>
            <span>第 {i + 1} 题</span>
            <span>
              {item.check?.score != null
                ? `${item.check.grade} · ${item.check.score}/100 · ${item.check.verdict}`
                : checkRunning(item.check)
                  ? '评分中…'
                  : item.gradingError || item.check
                    ? '评分失败'
                    : '待评分'}
            </span>
          </summary>
          <AnkiMarkdown content={item.card.question} />
          <h4>本次作答</h4>
          <AnkiMarkdown content={item.answer || '（未作答）'} />
          <h4>参考答案</h4>
          <AnkiMarkdown content={item.card.answer} />
          {item.check && <AnkiAnswerResult value={item.check} />}
          {item.gradingError && (
            <p className="anki-ai-error">
              {item.gradingError === 'CARD_DELETED'
                ? '卡片已删除，本题无法继续调用 AI；作答已保存。'
                : '本题评分记录已删除。'}
            </p>
          )}
        </details>
      ))}
    </section>
  );
}

export function AnkiPaperHistory() {
  const [papers, setPapers] = useState<PracticeSession[]>([]);
  const [selected, setSelected] = useState<PracticeSession | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const selectedId = selected?.id;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetchPracticeSessions('', controller.signal)
      .then(setPapers)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '历史加载失败');
      });
    return () => controller.abort();
  }, [open, refresh]);
  useEffect(() => {
    if (!selected || selected.status !== 'grading') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchPracticeSession(selected.id, controller.signal)
        .then(setSelected)
        .catch((cause) => {
          if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '结果加载失败');
        });
    }, 2500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selected]);
  useEffect(() => {
    if (!open || !selectedId) return;
    const controller = new AbortController();
    void fetchPracticeSession(selectedId, controller.signal)
      .then(setSelected)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '结果加载失败');
      });
    return () => controller.abort();
  }, [selectedId, refresh, open]);
  return (
    <div className="anki-paper-history">
      <button type="button" className="anki-ai-link" onClick={() => setOpen((v) => !v)}>
        {open ? '收起练习评分历史' : '查看练习评分历史'}
      </button>
      {open && (
        <>
          <button
            type="button"
            className="anki-ai-link"
            onClick={() => {
              setError('');
              setRefresh((v) => v + 1);
            }}
          >
            刷新记录
          </button>
          {error && (
            <p role="alert" className="anki-ai-error">
              {error}
            </p>
          )}
          {!papers.length && !error && <p>暂无练习评分记录。</p>}
          <div className="anki-paper-history-list">
            {papers.map((p) => (
              <button
                type="button"
                className="anki-rating-button"
                aria-pressed={selected?.id === p.id}
                key={p.id}
                onClick={() => {
                  setError('');
                  setSelected(p);
                }}
              >
                {p.date} ·{' '}
                {new Date(p.createdAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })} ·{' '}
                {p.status === 'succeeded'
                  ? '已评分'
                  : p.status === 'grading'
                    ? '评分中'
                    : p.status === 'failed'
                      ? '部分失败'
                      : '未提交'}
              </button>
            ))}
          </div>
          {selected && <AnkiPaperResult paper={selected} />}
        </>
      )}
    </div>
  );
}
