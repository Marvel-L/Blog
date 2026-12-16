import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnkiReview } from './AnkiReview';
import { AnkiAIDialog } from './AnkiAIDialog';
import { AnkiPaperHistory } from './AnkiPaperResult';
import { usePracticePaper } from './usePracticePaper';
import type { AnkiCard } from './anki-api';
import type { AICheck } from './anki-ai-api';
import type { PracticeSession } from './anki-paper-api';

const cards: AnkiCard[] = [0, 1].map((i) => ({
  id: `card${i}`,
  deckId: 'deck',
  question: `练习题目${i}`,
  answer: `参考答案${i}`,
  version: 1,
  dueAt: '2026-12-16T00:00:00Z',
  intervalDays: 0,
  repetitions: 0,
  easeFactor: 2.5,
  reviewCount: 0,
}));
const deck = { id: 'deck', categoryId: 'category', name: '练习库', total: 2, learned: 0, stable: 0, due: 2 };
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const basePaper = (): PracticeSession => ({
  id: 'paper',
  scope: '[null,null,false]',
  date: '2026-12-16',
  status: 'active',
  createdAt: '2026-12-16T09:00:00Z',
  items: cards.map((card, i) => ({
    id: `answer${i}`,
    card,
    position: i,
    answer: '',
    revision: 0,
    completed: false,
    updatedAt: '2026-12-16T09:00:00Z',
  })),
});
function graded(value: AICheck, score = 90): AICheck {
  return {
    ...value,
    status: 'succeeded',
    score,
    grade: 'S',
    verdict: '正确',
    result: {
      score,
      summary: '本次回答正确',
      strengths: ['正确点'],
      issues: [],
      suggestions: ['修正版回答：完整答案'],
    },
  };
}
function setup(existing?: PracticeSession) {
  let paper = existing ?? basePaper();
  const server = {
    get paper() {
      return paper;
    },
    set paper(value: PracticeSession) {
      paper = value;
    },
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/ai/settings'))
      return json({ available: true, configured: true, maskedKey: '***', updatedAt: null });
    if (url.endsWith('/queue'))
      return json({ cards: existing ? [] : cards, serverNow: '2026-12-16T10:00:00Z', previews: {} });
    if (url.endsWith('/cards')) return json({ cards });
    if (url.endsWith('/reviews') || url.endsWith('/practice')) {
      const body = JSON.parse(String(init?.body));
      const card = cards.find((c) => c.id === body.cardId)!;
      return json({ card: { ...card, version: card.version + 1, reviewCount: 1 } });
    }
    if (url.includes('/practice-scores'))
      return json({ checks: paper.items.flatMap((i) => (i.check ? [i.check] : [])), nextCursor: '' });
    if (url.includes('/ai-checks/')) {
      const check = paper.items.find((i) => i.check?.id === url.split('/').at(-1))?.check;
      return json({ check });
    }
    if (url.endsWith('/ai-checks?limit=20')) return json({ checks: [], nextCursor: '' });
    if (url.includes('/practice-sessions?') || (url.endsWith('/practice-sessions') && init?.method !== 'POST'))
      return json({ sessions: existing ? [{ ...paper, items: [] }] : [] });
    if (url.endsWith('/practice-sessions') && init?.method === 'POST') return json({ session: paper });
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      const id = url.split('/').at(-1);
      paper = {
        ...paper,
        items: paper.items.map((item) =>
          item.id === id
            ? {
                ...item,
                answer: body.answer,
                revision: item.revision + Number(item.answer !== body.answer),
                completed: item.completed || body.completed,
                check: item.answer === body.answer ? item.check : undefined,
              }
            : item,
        ),
      };
      return json({ session: paper });
    }
    if (url.endsWith('/grade')) {
      const id = url.split('/').at(-2);
      paper = {
        ...paper,
        items: paper.items.map((item) =>
          item.id === id
            ? {
                ...item,
                check: {
                  id: `check-${id}`,
                  cardId: item.card.id,
                  cardVersion: 1,
                  kind: 'practice',
                  status: 'queued',
                  questionSnapshot: item.card.question,
                  answerSnapshot: item.card.answer,
                  learnerAnswerSnapshot: item.answer,
                  answerRevision: item.revision,
                  createdAt: paper.createdAt,
                  score: null,
                  promptVersion: 'anki-practice-v1',
                  model: 'fixture',
                },
              }
            : item,
        ),
      };
      return json({ session: paper }, 202);
    }
    if (url.endsWith('/complete')) {
      const items = paper.items.map((item) => ({
        ...item,
        check: graded(
          item.check ?? {
            id: `check-${item.id}`,
            cardId: item.card.id,
            cardVersion: 1,
            status: 'queued',
            kind: 'practice',
            score: null,
            questionSnapshot: item.card.question,
            answerSnapshot: item.card.answer,
            learnerAnswerSnapshot: item.answer,
            answerRevision: item.revision,
            createdAt: paper.createdAt,
            promptVersion: 'anki-practice-v1',
            model: 'fixture',
          },
        ),
      }));
      paper = {
        ...paper,
        status: 'succeeded',
        items,
        result: {
          score: 90,
          grade: 'S',
          total: 2,
          graded: 2,
          correct: 2,
          partial: 0,
          wrong: 0,
          failed: 0,
          distribution: { S: 2, A: 0, B: 0, C: 0, D: 0 },
          items,
        },
      };
      return json({ session: paper }, 202);
    }
    return json({ session: paper });
  });
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, server };
}
const mount = () =>
  render(<AnkiReview decks={[deck]} deckId={null} userId="user" onExit={vi.fn()} onSessionSettled={vi.fn()} />);
beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('今日练习作答与评分', () => {
  it('输入后自动保存；快速切题先保存，评分未完成仍能前进，卡片库能回看本次作答', async () => {
    const { fetcher, server } = setup();
    const view = mount();
    const input = await screen.findByRole('textbox', { name: '我的答案' });
    fireEvent.change(input, { target: { value: '我自己的理解' } });
    await waitFor(() => expect(server.paper.items[0].answer).toBe('我自己的理解'));
    expect(screen.getByText('答案已保存')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '询问 AI 评分' }));
    await screen.findByText(/AI 正在评分/);
    const checkID = server.paper.items[0].check?.id;
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    await screen.findByText('练习题目1');
    expect(server.paper.items[0].check?.id).toBe(checkID);
    expect(server.paper.items[0].check?.status).toBe('queued');
    expect(screen.getByRole('textbox', { name: '我的答案' })).toHaveValue('');
    expect(screen.queryByText('参考答案1')).not.toBeInTheDocument();
    view.unmount();
    server.paper = {
      ...server.paper,
      items: server.paper.items.map((item) => (item.check ? { ...item, check: graded(item.check) } : item)),
    };
    render(<AnkiAIDialog card={cards[0]} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '复习评分记录' }));
    await screen.findByText('我自己的理解');
    expect(screen.getByLabelText('本题 AI 评分')).toHaveTextContent('S · 90/100');
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/grade'))).toHaveLength(1);
  });

  it('输入后直接下一题也保存；完成自动提交所有题目，总分和逐题分都保留', async () => {
    const { fetcher, server } = setup();
    mount();
    fireEvent.change(await screen.findByRole('textbox', { name: '我的答案' }), { target: { value: '第一题的答案' } });
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    await screen.findByText('练习题目1');
    fireEvent.change(screen.getByRole('textbox', { name: '我的答案' }), { target: { value: '第二题的答案' } });
    fireEvent.click(screen.getByRole('button', { name: '完成练习并评分' }));
    await screen.findByText('本轮卷面评分');
    await waitFor(() => expect(screen.getByLabelText('全量评分结果')).toHaveTextContent('S · 90/100'));
    expect(server.paper.items.map((i) => i.answer)).toEqual(['第一题的答案', '第二题的答案']);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/complete'))).toHaveLength(1);
    const result = screen.getByLabelText('全量评分结果');
    fireEvent.click(within(result).getByText('第 1 题'));
    expect(within(result).getByText('第一题的答案')).toBeInTheDocument();
  });

  it('刷新恢复已保存的答案及位置，即使已没有到期卡片', async () => {
    const p = basePaper();
    p.items[0] = { ...p.items[0], answer: '完成的第一题', completed: true, revision: 1 };
    p.items[1] = { ...p.items[1], answer: '保存的第二题', revision: 1 };
    setup(p);
    mount();
    expect(await screen.findByRole('textbox', { name: '我的答案' })).toHaveValue('保存的第二题');
    expect(screen.getByText('练习题目1')).toBeInTheDocument();
  });

  it('保存失败阻止切题，保留输入；重试成功后继续', async () => {
    const { fetcher, server } = setup();
    const original = fetcher.getMockImplementation()!;
    let failed = true;
    fetcher.mockImplementation((input, init) =>
      init?.method === 'PUT' && failed
        ? Promise.resolve(json({ error: { code: 'OFFLINE', message: '暂时离线' } }, 503))
        : original(input, init),
    );
    mount();
    fireEvent.change(await screen.findByRole('textbox', { name: '我的答案' }), { target: { value: '不能丢的答案' } });
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    await screen.findByText('暂时离线');
    expect(screen.getByText('练习题目0')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '我的答案' })).toHaveValue('不能丢的答案');
    expect(localStorage.getItem('anki:practice-answer:user:paper:answer0')).toContain('不能丢的答案');
    failed = false;
    fireEvent.click(screen.getByRole('button', { name: '下一题' }));
    await screen.findByText('练习题目1');
    expect(server.paper.items[0].answer).toBe('不能丢的答案');
  });

  it('保存期间继续输入，串行保存最新内容，晚到响应不会覆盖输入', async () => {
    const { fetcher, server } = setup();
    const original = fetcher.getMockImplementation()!;
    let release: (() => void) | undefined;
    let intercepted = false;
    fetcher.mockImplementation((input, init) => {
      if (init?.method === 'PUT' && !intercepted) {
        intercepted = true;
        return new Promise<Response>((resolve) => {
          release = () => {
            void original(input, init).then(resolve);
          };
        });
      }
      return original(input, init);
    });
    mount();
    const input = await screen.findByRole('textbox', { name: '我的答案' });
    fireEvent.change(input, { target: { value: '第一版' } });
    fireEvent.blur(input);
    await waitFor(() => expect(release).toBeDefined());
    fireEvent.change(input, { target: { value: '最终版' } });
    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(server.paper.items[0].answer).toBe('最终版'));
    expect(input).toHaveValue('最终版');
    const writes = fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(writes.map(([, init]) => JSON.parse(String(init?.body)).answer)).toEqual(['第一版', '最终版']);
  });

  it('今日练习历史重新打开保存的完整报告', async () => {
    const { server, fetcher } = setup(basePaper());
    await fetcher('/api/v1/anki/practice-sessions/paper/complete', { method: 'POST' });
    render(<AnkiPaperHistory />);
    fireEvent.click(screen.getByRole('button', { name: '查看练习评分历史' }));
    fireEvent.click(await screen.findByRole('button', { name: /已评分/ }));
    await waitFor(() => expect(screen.getByLabelText('全量评分结果')).toHaveTextContent('S · 90/100'));
    expect(server.paper.result?.items).toHaveLength(2);
  });

  it('单题提交尚未返回就完成最后一题，仍自动提交整份评分', async () => {
    const existing = basePaper();
    existing.items[0].completed = true;
    const { fetcher, server } = setup(existing);
    const original = fetcher.getMockImplementation()!;
    let release: (() => void) | undefined;
    fetcher.mockImplementation((input, init) =>
      String(input).endsWith('/grade')
        ? new Promise<Response>((resolve) => {
            release = () => void original(input, init).then(resolve);
          })
        : original(input, init),
    );
    mount();
    fireEvent.change(await screen.findByRole('textbox', { name: '我的答案' }), { target: { value: '最后一题作答' } });
    fireEvent.click(screen.getByRole('button', { name: '询问 AI 评分' }));
    await waitFor(() => expect(release).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: '完成练习并评分' }));
    await screen.findByText('本轮练习完成');
    await act(async () => release?.());
    await waitFor(() => expect(screen.getByLabelText('全量评分结果')).toHaveTextContent('S · 90/100'));
    expect(server.paper.items[1].answer).toBe('最后一题作答');
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/complete'))).toHaveLength(1);
  });

  it('晚到的轮询不会撤销已完成标记或覆盖生成成功的评分', async () => {
    const { fetcher, server } = setup();
    const original = fetcher.getMockImplementation()!;
    let release: (() => void) | undefined;
    fetcher.mockImplementation((input, init) => {
      if (String(input).endsWith('/practice-sessions/paper') && !release) {
        const stale = structuredClone(server.paper);
        return new Promise<Response>((resolve) => {
          release = () => resolve(json({ session: stale }));
        });
      }
      return original(input, init);
    });
    const view = renderHook(() => usePracticePaper('user'));
    await act(async () => {
      await view.result.current.initialize(cards, 'today', false, new AbortController().signal);
      await view.result.current.grade('answer0');
    });
    await waitFor(() => expect(release).toBeDefined(), { timeout: 4000 });
    server.paper = {
      ...server.paper,
      items: server.paper.items.map((i) => (i.check ? { ...i, check: graded(i.check) } : i)),
    };
    await act(async () => {
      await view.result.current.flush('answer0', true);
      release?.();
    });
    expect(view.result.current.paper?.items[0].completed).toBe(true);
    expect(view.result.current.paper?.items[0].check?.status).toBe('succeeded');
  });

  it('沿用原来的自评完成流程也自动给出全量评分', async () => {
    const { fetcher } = setup();
    mount();
    for (let i = 0; i < cards.length; i++) {
      fireEvent.change(await screen.findByRole('textbox', { name: '我的答案' }), { target: { value: `作答${i}` } });
      fireEvent.click(screen.getByRole('button', { name: '显示答案' }));
      fireEvent.click(screen.getByRole('button', { name: /正确.*能够完整回忆/ }));
      if (i === 0) await screen.findByText('练习题目1');
    }
    await waitFor(() => expect(screen.getByLabelText('全量评分结果')).toHaveTextContent('S · 90/100'));
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/reviews'))).toHaveLength(2);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/complete'))).toHaveLength(1);
  });
});
