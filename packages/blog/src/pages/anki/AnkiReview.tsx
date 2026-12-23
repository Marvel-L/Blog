/**
 * 到期练习及全量主动练习共享会话。
 * 全量（含库内随机浏览）复用 /practice，推荐依赖服务端队列时间；默认到期仍用 /reviews。
 *
 * 行为约束：
 * - 初始只显示 Q；答案默认不在可访问性树中渲染，自评控件仅在揭示后可用；
 * - 切换卡片自动隐藏答案；
 * - 一次评价 = POST /anki/reviews，携带 card version 与一次性 mutationId：
 *   双击在提交期间被禁用；失败后「重试」复用同一 mutationId，服务端幂等去重，不虚增完成量；
 * - 失败留在当前卡，不推进下一张；
 * - 间隔只展示服务端预览/响应，客户端不推算排期。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hasOpenOverlay } from '@/hooks/useModalOverlay';
import { AnkiMarkdown } from './AnkiMarkdown';
import { AnkiCardTags } from './AnkiTags';
import { matchesTag } from './anki-tags';
import { AnkiCardCounts } from './AnkiCardCounts';
import { prioritizeCards } from './anki-priority';
import { usePracticePaper } from './usePracticePaper';
import { AnkiAnswerResult, AnkiPaperHistory, AnkiPaperResult } from './AnkiPaperResult';
import {
  fetchDeckQueue,
  fetchDeckCards,
  submitPractice,
  newMutationId,
  isUnauthorized,
  readReviewPreview,
  submitReview,
  type AnkiCard,
  type AnkiDeckSummary,
  type AnkiReviewRequest,
  type AnkiRating,
} from './anki-api';

interface AnkiReviewProps {
  decks: AnkiDeckSummary[];
  deckId: string | null;
  tag?: string | null;
  onExit: () => void;
  onSessionSettled: () => void;
  browse?: boolean;
  deckName?: string;
  userId?: string;
}

type ReviewPhase = 'loading' | 'active' | 'done' | 'error';

const RATING_LABELS: Array<{ rating: AnkiRating; label: string; hint: string }> = [
  { rating: 'wrong', label: '错误', hint: '没有想起来' },
  { rating: 'hard', label: '模糊', hint: '记得不完整' },
  { rating: 'correct', label: '正确', hint: '能够完整回忆' },
];

const formatNext = (card: AnkiCard): string => (card.intervalDays >= 1 ? `${card.intervalDays} 天后` : '稍后再练');

export function AnkiReview({
  decks,
  deckId,
  tag = null,
  onExit,
  onSessionSettled,
  browse = false,
  deckName,
  userId = 'session',
}: AnkiReviewProps) {
  const paper = usePracticePaper(userId);
  const [fullPractice, setFullPractice] = useState(browse);
  const [phase, setPhase] = useState<ReviewPhase>('loading');
  const [error, setError] = useState('');
  const [cards, setCards] = useState<AnkiCard[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showIntervals, setShowIntervals] = useState(false);
  const [customDays, setCustomDays] = useState('7');
  const [queuePreviews, setQueuePreviews] = useState<unknown>(null);
  const [lastRecord, setLastRecord] = useState('');
  // 失败重试复用同一 mutationId：网络恢复后不会产生第二条记录。
  const retryRef = useRef<AnkiReviewRequest | null>(null);
  const cancelledRef = useRef(false);
  const submittingRef = useRef(false);
  const submitController = useRef<AbortController | null>(null);
  const queueTargets = useRef(
    deckId
      ? decks.find((deck) => deck.id === deckId)?.dailyPracticeEnabled === false
        ? []
        : [deckId]
      : decks.filter((deck) => deck.dailyPracticeEnabled !== false && deck.due > 0).map((deck) => deck.id),
  );
  const allTargetsRef = useRef<string[]>([]);
  allTargetsRef.current = decks
    .filter((deck) => deck.dailyPracticeEnabled !== false && deck.total > 0)
    .map((deck) => deck.id);
  const readController = useRef<AbortController | null>(null);
  const sessionRef = useRef<HTMLDivElement>(null);
  const [loadToken, setLoadToken] = useState(0);
  const [queueWarning, setQueueWarning] = useState('');
  const freshPaper = useRef(false);
  const { initialize: initializePaper } = paper;

  useEffect(() => {
    cancelledRef.current = false;
    const controller = new AbortController();
    readController.current = controller;
    const targets = fullPractice ? (browse && deckId ? [deckId] : allTargetsRef.current) : queueTargets.current;
    setPhase('loading');
    setError('');
    setQueueWarning('');
    setIndex(0);
    setRevealed(false);
    retryRef.current = null;
    setLastRecord('');
    setCustomDays('7');
    Promise.allSettled(
      targets.map(async (targetId) => {
        if (!fullPractice) return fetchDeckQueue(targetId, controller.signal);
        const [allCards, queue] = await Promise.all([
          fetchDeckCards(targetId, controller.signal),
          fetchDeckQueue(targetId, controller.signal),
        ]);
        return { ...queue, cards: allCards, dueCards: queue.cards };
      }),
    )
      .then(async (results) => {
        if (cancelledRef.current || controller.signal.aborted) return;
        const failures = results.filter((result) => result.status === 'rejected');
        const loaded = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
        if (failures.some((result) => isUnauthorized(result.reason))) {
          setError('登录已失效，请重新登录');
          setPhase('error');
          return;
        }
        if (failures.length > 0 && loaded.length === 0) {
          setError(fullPractice ? '全量卡片加载失败，请重试。' : '到期队列加载失败，请重试。');
          setPhase('error');
          return;
        }
        const sourceCards = loaded
          .flatMap((result) => result.cards)
          .filter(
            (card) =>
              (browse || card.dailyPracticeEnabled !== false) && matchesTag(card, fullPractice && !browse ? null : tag),
          );
        const dueIds = new Set(
          loaded.flatMap((result) => ('dueCards' in result ? result.dueCards.map((card) => card.id) : [])),
        );
        const serverNow =
          loaded
            .map((result) => result.serverNow)
            .filter((time) => Number.isFinite(Date.parse(time)))
            .sort()
            .at(-1) ?? '';
        const allCards = fullPractice
          ? prioritizeCards(sourceCards, dueIds, serverNow)
          : sourceCards.sort(
              (a, b) =>
                Number(a.reviewCount === 0) - Number(b.reviewCount === 0) ||
                a.dueAt.localeCompare(b.dueAt) ||
                a.id.localeCompare(b.id),
            );
        if (fullPractice && loaded.length > 0 && !serverNow) {
          setQueueWarning('服务端时间暂不可用，已按到期队列与下次复习时间推荐，不计算相对逾期程度。');
        }
        const previews: Record<string, unknown> = {};
        for (const result of loaded) {
          for (const card of result.cards) {
            const preview = readReviewPreview(result.previews, card.id);
            if (preview) previews[card.id] = preview;
          }
        }
        if (failures.length > 0) {
          const message = '部分卡片库队列加载失败，请返回卡片库后重试未加载的部分。';
          setQueueWarning(message);
          if (allCards.length === 0) {
            setError(message);
            setPhase('error');
            return;
          }
        }
        const restored = !browse
          ? await initializePaper(
              allCards,
              JSON.stringify([deckId, tag, fullPractice]),
              freshPaper.current,
              controller.signal,
            )
          : null;
        if (cancelledRef.current || controller.signal.aborted) return;
        freshPaper.current = false;
        setQueuePreviews(previews);
        const sessionCards = restored?.items.map((item) => item.card) ?? allCards;
        setCards(sessionCards);
        if (restored) {
          const next = restored.items.findIndex((item) => !item.completed);
          setIndex(next < 0 ? restored.items.length - 1 : next);
        }
        setPhase(sessionCards.length > 0 ? 'active' : 'done');
      })
      .catch(() => {
        if (cancelledRef.current || controller.signal.aborted) return;
        setError('到期队列加载失败，请重试。');
        setPhase('error');
      });
    return () => {
      cancelledRef.current = true;
      controller.abort();
      submitController.current?.abort();
    };
  }, [loadToken, tag, fullPractice, browse, deckId, initializePaper]);

  useEffect(() => {
    if (phase === 'active') sessionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  }, [index, loadToken, phase]);

  const restartFullPractice = () => {
    if (submittingRef.current) return;
    readController.current?.abort();
    freshPaper.current = true;
    paper.reset();
    setFullPractice(true);
    setLoadToken((value) => value + 1);
  };

  const goTo = (next: number) => {
    if (submittingRef.current || retryRef.current || next < 0 || next >= cards.length) return;
    setIndex(next);
    setRevealed(false);
    setError('');
    setLastRecord('');
  };

  const current = cards[index];
  const currentAnswer = paper.paper?.items.find((item) => item.card.id === current?.id);
  const exit = async () => {
    if (currentAnswer && !(await paper.flush(currentAnswer.id))) return;
    onExit();
  };
  const nextQuestion = async () => {
    if (!currentAnswer || submittingRef.current || retryRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (!(await paper.flush(currentAnswer.id, true)) || cancelledRef.current) return;
      if (index + 1 >= cards.length) {
        setPhase('done');
        void paper.grade();
      } else {
        setIndex(index + 1);
        setRevealed(false);
        setError('');
      }
    } finally {
      submittingRef.current = false;
      if (!cancelledRef.current) setSubmitting(false);
    }
  };
  const currentPreview = useMemo(
    () => (current ? readReviewPreview(queuePreviews, current.id) : null),
    [queuePreviews, current],
  );

  const sendReview = useCallback(
    async (payload: AnkiReviewRequest) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      const controller = new AbortController();
      submitController.current = controller;
      setSubmitting(true);
      setError('');
      try {
        if (currentAnswer && !(await paper.flush(currentAnswer.id, true))) return;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
        const updated =
          fullPractice && payload.rating
            ? await submitPractice({ ...payload, rating: payload.rating }, signal)
            : await submitReview(payload, signal);
        if (cancelledRef.current || controller.signal.aborted) return;
        setCards((prev) => prev.map((card) => (card.id === updated.id ? updated : card)));
        retryRef.current = null;
        setLastRecord(`已记录 · 下次 ${formatNext(updated)}`);
        const nextIndex = index + 1;
        setIndex(nextIndex);
        setRevealed(false);
        setCustomDays('7');
        if (nextIndex >= cards.length) {
          setPhase('done');
          onSessionSettled();
          if (paper.paper) void paper.grade();
        }
      } catch (cause) {
        if (cancelledRef.current) return;
        // 失败留在当前卡，不推进；保留 payload 供重试复用 mutationId。
        retryRef.current = payload;
        setError(cause instanceof Error ? cause.message : '评价提交失败，请重试');
      } finally {
        submittingRef.current = false;
        if (!cancelledRef.current) setSubmitting(false);
      }
    },
    [cards.length, index, onSessionSettled, fullPractice, currentAnswer, paper],
  );

  const rate = useCallback(
    (rating: AnkiRating, custom?: number) => {
      if (!current || submitting || !revealed || retryRef.current) return;
      const payload: AnkiReviewRequest = {
        cardId: current.id,
        version: current.version,
        mutationId: newMutationId(),
        rating,
        ...(typeof custom === 'number' ? { customDays: custom } : {}),
      };
      void sendReview(payload);
    },
    [current, revealed, submitting, sendReview],
  );

  const rateCustom = useCallback(() => {
    const days = Number(customDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setError('自定义天数应为 1–365 之间的整数。');
      return;
    }
    // 自定义天数独立语义：不传 rating，由服务端按自定义间隔排期，不推断答对/答错。
    if (!current || submitting || !revealed) return;
    const payload: AnkiReviewRequest = {
      cardId: current.id,
      version: current.version,
      mutationId: newMutationId(),
      customDays: days,
    };
    void sendReview(payload);
  }, [current, customDays, revealed, submitting, sendReview]);

  // 空格揭示答案（输入框/弹层打开时不触发）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || phase !== 'active' || revealed || hasOpenOverlay()) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button,input,select,textarea,a')) return;
      event.preventDefault();
      setRevealed(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, revealed]);

  if (phase === 'loading') {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <p className="text-sm text-zinc-400">{fullPractice ? '正在准备全量练习…' : '正在准备今日练习…'}</p>
      </div>
    );
  }

  if (phase === 'done') {
    return (
      <div className="space-y-5">
        <div className="rounded-surface border border-zinc-200 bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-sky-100 text-sky-700">
            ✓
          </div>
          <h1 className="text-2xl font-bold text-ink">
            {cards.length === 0
              ? fullPractice
                ? '暂无可练习卡片'
                : '暂无到期卡片'
              : queueWarning
                ? '已加载卡片练习完成'
                : '本轮练习完成'}
          </h1>
          <p className="mt-3 text-sm text-zinc-500">答错的卡片会在稍后重新到期；自定义间隔不会推断对错。</p>
          {queueWarning && (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {queueWarning}
            </p>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="anki-rating-button"
              disabled={browse ? !deckId : allTargetsRef.current.length === 0}
              onClick={restartFullPractice}
            >
              {browse ? '重新洗牌' : '手动全量练习'}
            </button>
            <button
              type="button"
              className="rounded-full border border-[#087ae9] bg-[#087ae9] px-[17px] py-[9px] text-sm font-medium text-white inline-flex items-center justify-center gap-2 whitespace-nowrap"
              onClick={onExit}
            >
              返回卡片库
            </button>
          </div>
        </div>
        {paper.paper && <AnkiPaperResult paper={paper.paper} />}
        {paper.paper?.status === 'failed' && (
          <button
            type="button"
            className="anki-rating-button"
            disabled={paper.grading}
            onClick={() => void paper.grade()}
          >
            重新评分失败题目
          </button>
        )}
        {paper.error && (
          <p role="status" className="anki-ai-error">
            {paper.error}
            {paper.paper && (
              <button
                type="button"
                className="anki-ai-link"
                disabled={paper.grading}
                onClick={() => void paper.grade()}
              >
                重试提交评分
              </button>
            )}
          </p>
        )}
        {!browse && <AnkiPaperHistory />}
      </div>
    );
  }

  if (phase === 'error' || !current) {
    return (
      <div className="rounded-surface border border-zinc-200 bg-white p-8 text-center">
        <h1 className="text-xl font-bold text-ink">练习暂时不可用</h1>
        <p className="mt-3 text-sm text-zinc-500" role="alert">
          {error || '请稍后重试。'}
        </p>
        <button
          type="button"
          className="mt-5 mr-4 text-sm text-[#087ae9]"
          onClick={() => setLoadToken((token) => token + 1)}
        >
          重新加载队列
        </button>
        {!browse && (
          <button
            type="button"
            className="anki-rating-button mr-3"
            disabled={allTargetsRef.current.length === 0}
            onClick={restartFullPractice}
          >
            手动全量练习
          </button>
        )}
        <button
          type="button"
          className="rounded-full border border-[#087ae9] bg-[#087ae9] px-[17px] py-[9px] text-sm font-medium text-white inline-flex items-center justify-center gap-2 whitespace-nowrap mt-5"
          onClick={() => void exit()}
        >
          返回卡片库
        </button>
      </div>
    );
  }

  const total = cards.length;
  const percent = total > 0 ? Math.round((index / total) * 100) : 0;

  return (
    <div
      ref={sessionRef}
      className="anki-review space-y-5"
      aria-label={browse ? '随机浏览练习' : fullPractice ? '手动全量练习' : '今日练习'}
    >
      <div className="anki-review-toolbar flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-500">
        <button
          type="button"
          className="rounded-full border border-[#e9edf1] bg-white px-[17px] py-[9px] text-sm font-medium text-[#202124] inline-flex items-center justify-center gap-2 whitespace-nowrap"
          onClick={() => void exit()}
        >
          {browse ? '返回卡片库' : '退出练习'}
        </button>
        <span aria-live="polite">
          {browse ? `随机浏览 · ${index + 1} / ${cards.length}` : `第 ${Math.min(index + 1, total)} / ${total} 张`}
        </span>
        <button
          type="button"
          className="anki-rating-button"
          disabled={submitting || Boolean(retryRef.current) || (!browse && allTargetsRef.current.length === 0)}
          onClick={restartFullPractice}
        >
          {browse ? '重新洗牌' : '手动全量练习'}
        </button>
      </div>

      <div
        className="h-1 overflow-hidden rounded-full bg-zinc-100"
        role="progressbar"
        aria-label="本轮练习进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-full rounded-full bg-sky-600" style={{ width: `${percent}%` }} />
      </div>

      {lastRecord && revealed === false && (
        <p className="text-xs text-emerald-600" role="status">
          {lastRecord}
        </p>
      )}

      {fullPractice && (
        <p className="text-xs text-zinc-500">
          {browse ? `${deckName ?? ''}${tag !== null ? ` · ${tag || '无标签'}` : ''} · ` : '全部卡片库 · '}
          按遗忘优先级推荐：到期复习、新卡、未到期复习，同优先级随机；仅自评计入练习并更新排期。
        </p>
      )}
      <article aria-label="当前卡牌" className="rounded-surface border border-zinc-200 bg-white p-6 md:p-8">
        <span className="text-xs font-semibold text-sky-600" aria-hidden="true">
          Q
        </span>
        <div role="heading" aria-level={2} className="mt-1">
          <AnkiMarkdown content={current.question} className="anki-question" />
        </div>
        {!browse && (
          <section className="anki-answer-input" aria-label="本题作答">
            <div className="anki-answer-label">
              <label htmlFor="anki-learner-answer">我的答案</label>
              <span role="status">{paper.saveStatus || '正在准备自动保存…'}</span>
            </div>
            <textarea
              id="anki-learner-answer"
              value={currentAnswer ? paper.answerFor(currentAnswer.id) : ''}
              disabled={!currentAnswer || submitting}
              maxLength={20000}
              rows={6}
              placeholder="写下你的理解，输入后自动保存…"
              onChange={(event) => currentAnswer && paper.setAnswer(currentAnswer.id, event.target.value)}
              onBlur={() => currentAnswer && void paper.flush(currentAnswer.id)}
            />
            <div className="anki-ai-actions">
              <button
                type="button"
                className="anki-rating-button anki-ai-primary"
                disabled={!currentAnswer || paper.grading || submitting}
                onClick={() => currentAnswer && void paper.grade(currentAnswer.id)}
              >
                {paper.grading ? '正在提交评分…' : '询问 AI 评分'}
              </button>
              <span className="anki-ai-subtitle">S≥90 · A≥80 · B≥70 · C≥60 · D&lt;60</span>
            </div>
            {paper.error && (
              <p role="status" className="anki-ai-error">
                {paper.error}
                {currentAnswer ? (
                  <button
                    type="button"
                    className="anki-ai-link"
                    disabled={paper.grading}
                    onClick={() =>
                      paper.saveStatus.includes('失败')
                        ? void paper.flush(currentAnswer.id)
                        : void paper.grade(currentAnswer.id)
                    }
                  >
                    {paper.saveStatus.includes('失败') ? '重试保存' : '重试 AI 评分'}
                  </button>
                ) : (
                  <button type="button" className="anki-ai-link" onClick={() => setLoadToken((v) => v + 1)}>
                    重试准备答案
                  </button>
                )}
              </p>
            )}
            {currentAnswer?.check &&
              (paper.answerFor(currentAnswer.id) === currentAnswer.check.learnerAnswerSnapshot ? (
                <AnkiAnswerResult value={currentAnswer.check} />
              ) : (
                <p className="anki-ai-subtitle">答案已修改，上次评分保留在卡片库；可重新询问 AI。</p>
              ))}
          </section>
        )}
        {/* 答案未揭示时不渲染进 DOM/可访问树，自评控件仅揭示后可用。 */}
        {revealed && (
          <section aria-label="卡片答案" className="mt-6 border-t border-zinc-100 pt-5">
            <div className="text-xs font-semibold text-zinc-400">A · 参考答案</div>
            <AnkiMarkdown content={current.answer} className="mt-2" />
          </section>
        )}
        <AnkiCardTags tags={current.tags} />
        <AnkiCardCounts card={current} />
        <p className="mt-4 text-xs text-zinc-400">
          {revealed ? '已揭示答案，请根据回忆情况评价' : '答案已隐藏，先试着回忆'}
        </p>
      </article>

      {queueWarning && (
        <p role="alert" className="text-sm text-red-600">
          {queueWarning}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-surface border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
          {retryRef.current && (
            <button
              type="button"
              className="ml-3 underline"
              disabled={submitting}
              onClick={() => retryRef.current && void sendReview(retryRef.current)}
            >
              重试
            </button>
          )}
        </div>
      )}

      {!revealed && !browse ? (
        <div className="text-center">
          <button
            type="button"
            className="rounded-full border border-[#087ae9] bg-[#087ae9] px-[17px] py-[9px] text-sm font-medium text-white inline-flex items-center justify-center gap-2 whitespace-nowrap min-h-11 px-8"
            onClick={() => setRevealed(true)}
          >
            显示答案
          </button>
          <p className="mt-2 text-xs text-zinc-400">先在心里回答，再点击按钮或按空格键。</p>
        </div>
      ) : revealed ? (
        <div className="space-y-4">
          {!fullPractice && (
            <label className="flex items-center gap-2 text-sm text-zinc-500">
              <input
                type="checkbox"
                checked={showIntervals}
                onChange={(event) => setShowIntervals(event.target.checked)}
              />
              显示下次间隔
            </label>
          )}
          <div className="anki-review-ratings grid grid-cols-3 gap-2" role="group" aria-label="评价这次回忆">
            {RATING_LABELS.map(({ rating, label, hint }) => {
              // SM2 三档映射：错误=10 分钟学习步；hard/correct 本次共用 nextDays（EF 差异影响未来）。
              const preview = rating === 'wrong' ? currentPreview?.againMinutes : currentPreview?.nextDays;
              return (
                <button
                  key={rating}
                  type="button"
                  disabled={submitting || Boolean(retryRef.current)}
                  onClick={() => rate(rating)}
                  className="rounded-surface border border-zinc-200 bg-white px-2 py-3 text-center transition-colors hover:border-sky-400 disabled:opacity-50"
                >
                  <strong className="block text-sm text-ink">{label}</strong>
                  <small className="mt-0.5 block text-xs text-zinc-400">
                    {showIntervals && !fullPractice && typeof preview === 'number'
                      ? rating === 'wrong'
                        ? `${preview} 分钟后`
                        : `${preview} 天后`
                      : hint}
                  </small>
                </button>
              );
            })}
          </div>
          {!fullPractice && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-500">
              <label htmlFor="anki-custom-days" className="shrink-0">
                或自行指定
              </label>
              <input
                id="anki-custom-days"
                type="number"
                min={1}
                max={365}
                step={1}
                value={customDays}
                onChange={(event) => setCustomDays(event.target.value)}
                className="w-24 rounded-md border border-zinc-200 bg-white px-3 py-2 text-[#202124]"
                style={{ colorScheme: 'light' }}
                aria-label="自定义复习天数"
              />
              <span>天后</span>
              <button
                type="button"
                className="text-sm font-medium text-[#087ae9] hover:opacity-80"
                disabled={submitting}
                onClick={rateCustom}
              >
                按此间隔继续
              </button>
            </div>
          )}
          <p className="text-xs text-zinc-400">
            {fullPractice
              ? '主动自评计入正式练习，并由服务端更新复习排期。'
              : '服务端按自评或自定义间隔排期；自定义间隔不推断答对或答错。'}
          </p>
        </div>
      ) : null}
      {!browse && currentAnswer && (
        <div className="anki-answer-navigation">
          <button
            type="button"
            className="anki-rating-button"
            disabled={index === 0 || submitting || Boolean(retryRef.current)}
            onClick={async () => {
              if (await paper.flush(currentAnswer.id)) goTo(index - 1);
            }}
          >
            上一题
          </button>
          <button
            type="button"
            className="anki-rating-button"
            disabled={submitting || Boolean(retryRef.current)}
            onClick={() => void nextQuestion()}
          >
            {index + 1 === cards.length ? '完成练习并评分' : '下一题'}
          </button>
        </div>
      )}
      {!browse && <AnkiPaperHistory />}
      {browse && (
        <div className="flex flex-wrap justify-between gap-3">
          <button
            type="button"
            className="anki-rating-button"
            disabled={index === 0 || submitting || Boolean(retryRef.current)}
            onClick={() => goTo(index - 1)}
          >
            上一张
          </button>
          <button
            type="button"
            className="anki-rating-button"
            disabled={submitting || Boolean(retryRef.current)}
            onClick={() => setRevealed((value) => !value)}
          >
            {revealed ? '收起答案' : '显示答案'}
          </button>
          <button
            type="button"
            className="anki-rating-button"
            disabled={index >= cards.length - 1 || submitting || Boolean(retryRef.current)}
            onClick={() => goTo(index + 1)}
          >
            下一张
          </button>
        </div>
      )}
    </div>
  );
}
