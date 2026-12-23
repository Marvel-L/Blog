import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Anki from './Anki';
import { AnkiDeckDetail } from './AnkiDeckDetail';
import { AnkiBrowse } from './AnkiBrowse';
import { AnkiReview } from './AnkiReview';
import { AnkiDialogs } from './AnkiDialogs';
import { AnkiDailyPracticeSwitch } from './AnkiDailyPracticeSwitch';
import { fetchDashboard, fetchDeckCards, type AnkiCard, type AnkiDeckSummary } from './anki-api';
import { usePracticePaper } from './usePracticePaper';
import type { PracticeSession } from './anki-paper-api';

const card = (id = 'card1', enabled = true): AnkiCard => ({
  id,
  deckId: 'deck1',
  question: `问题${id}`,
  answer: `答案${id}`,
  dailyPracticeEnabled: enabled,
  dueAt: '2026-12-20T00:00:00Z',
  intervalDays: 0,
  repetitions: 0,
  easeFactor: 2.5,
  reviewCount: 0,
  version: 1,
});
const deck = (enabled = true): AnkiDeckSummary => ({
  id: 'deck1',
  categoryId: 'category1',
  name: '大卡片库',
  dailyPracticeEnabled: enabled,
  total: 1,
  learned: 0,
  stable: 0,
  due: enabled ? 1 : 0,
});
const dashboard = (decks = [deck()]) => ({
  categories: [{ id: 'category1', name: '编程' }],
  decks,
  goal: 12,
  today: '2026-12-23',
  todayCards: 0,
  timeZone: 'Asia/Shanghai',
  history: [{ date: '2026-12-23', uniqueCards: 0, reviews: 0, goal: 12 }],
});
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const paper = (cards: AnkiCard[], id = 'paper1'): PracticeSession => ({
  id,
  scope: '[null,null,false]',
  date: '2026-12-23',
  status: 'active',
  createdAt: '2026-12-23T00:00:00Z',
  items: cards.map((card, position) => ({
    id: `answer-${card.id}`,
    card,
    position,
    answer: '',
    revision: 0,
    completed: false,
    updatedAt: '2026-12-23T00:00:00Z',
  })),
});
const mountPage = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Anki />
      </MemoryRouter>
    </HelmetProvider>,
  );
function setup(initialDecks = [deck()], initialCards = [card()]) {
  let decks = initialDecks;
  let cards = initialCards;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/me')) return json({ user: { id: 'user1', login: 'alice' } });
    if (url.endsWith('/dashboard')) return json(dashboard(decks));
    if (url.endsWith('/tags')) return json({ tags: [] });
    if (url.endsWith('/daily-practice') && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      if (url.includes('/decks/')) {
        decks = decks.map((value) =>
          value.id === url.split('/').at(-2)
            ? {
                ...value,
                dailyPracticeEnabled: body.dailyPracticeEnabled,
                due: body.dailyPracticeEnabled ? cards.filter((c) => c.dailyPracticeEnabled !== false).length : 0,
              }
            : value,
        );
        return json(decks.find((value) => value.id === url.split('/').at(-2)));
      }
      cards = cards.map((value) =>
        value.id === url.split('/').at(-2)
          ? { ...value, dailyPracticeEnabled: body.dailyPracticeEnabled, version: value.version + 1 }
          : value,
      );
      return json(cards.find((value) => value.id === url.split('/').at(-2)));
    }
    if (url.endsWith('/cards')) return json({ cards: cards.filter((c) => c.deckId === url.split('/').at(-2)) });
    if (url.endsWith('/queue')) {
      const id = url.split('/').at(-2);
      return json({
        cards:
          decks.find((d) => d.id === id)?.dailyPracticeEnabled === false
            ? []
            : cards.filter((c) => c.deckId === id && c.dailyPracticeEnabled !== false),
        serverNow: '2026-12-23T00:00:00Z',
      });
    }
    if (url.includes('/practice-sessions?')) return json({ sessions: [] });
    if (url.endsWith('/practice-sessions') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      return json({
        session: paper(
          cards.filter((c) => body.cardIds.includes(c.id)),
          body.id,
        ),
      });
    }
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('今日练习开关', () => {
  it('关闭卡片库同步云端和今日待练数量，随机浏览入口保留；重新进入仍关闭', async () => {
    const fetcher = setup();
    const mounted = mountPage();
    const toggle = await screen.findByRole('switch', { name: '大卡片库参与今日练习' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(await screen.findByRole('button', { name: '今日练习已关闭' })).toBeDisabled();
    const collection = screen.getByRole('region', { name: '卡片库' });
    expect(within(collection).getByRole('button', { name: '随机浏览' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '暂无到期卡片' })).toBeDisabled();
    const patch = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ dailyPracticeEnabled: false });
    mounted.unmount();
    mountPage();
    expect(await screen.findByRole('switch', { name: '大卡片库参与今日练习' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('卡片开关只改变资格，仍留在全部卡片列表，保留答案和版本', async () => {
    const fetcher = setup();
    render(
      <AnkiDeckDetail
        deck={deck()}
        categoryName="编程"
        onBack={vi.fn()}
        onNewCard={vi.fn()}
        onEditCard={vi.fn()}
        onBrowse={vi.fn()}
        onPractice={vi.fn()}
      />,
    );
    const toggle = await screen.findByRole('switch', { name: '问题card1参与今日练习' });
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByText('问题card1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看答案' }));
    expect(screen.getByText('答案card1')).toBeInTheDocument();
    const patch = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ dailyPracticeEnabled: false, version: 1 });
    expect((await fetchDeckCards('deck1'))[0]).toMatchObject({ dailyPracticeEnabled: false, version: 2 });
  });

  it('库关闭时仍允许调整卡片的独立开关，库内浏览与全部卡片可用', async () => {
    setup([deck(false)], [card()]);
    render(
      <AnkiDeckDetail
        deck={deck(false)}
        categoryName="编程"
        onBack={vi.fn()}
        onNewCard={vi.fn()}
        onEditCard={vi.fn()}
        onBrowse={vi.fn()}
        onPractice={vi.fn()}
      />,
    );
    expect(await screen.findByRole('switch', { name: '问题card1参与今日练习' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '随机浏览' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '今日练习已关闭' })).toBeDisabled();
  });

  it('关闭的卡片库和卡片仍出现在全量随机浏览中', async () => {
    const fetcher = setup([deck(false)], [card('card1', false)]);
    render(<AnkiBrowse deckId="deck1" deckName="大卡片库" onExit={vi.fn()} />);
    expect(await screen.findByText('问题card1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '显示答案' }));
    expect(screen.getByText('答案card1')).toBeInTheDocument();
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('今日练习内手动全量练习也排除关闭的库和卡片', async () => {
    const enabled = { ...card('enabled'), dueAt: '2099-01-01T00:00:00Z' };
    const disabled = card('disabled', false);
    const other = { ...card('other'), deckId: 'deck2' };
    const decks = [
      { ...deck(), total: 2 },
      { ...deck(false), id: 'deck2' },
    ];
    const fetcher = setup(decks, [enabled, disabled, other]);
    render(<AnkiReview decks={decks} deckId={null} onExit={vi.fn()} onSessionSettled={vi.fn()} />);
    await screen.findByText('问题enabled');
    fireEvent.click(screen.getByRole('button', { name: '手动全量练习' }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/deck1/cards'))).toBe(true));
    expect(await screen.findByText('问题enabled')).toBeInTheDocument();
    expect(screen.queryByText('问题disabled')).not.toBeInTheDocument();
    expect(screen.queryByText('问题other')).not.toBeInTheDocument();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/deck2/'))).toBe(false);
    const creation = fetcher.mock.calls.filter(
      ([url, init]) => String(url).endsWith('/practice-sessions') && init?.method === 'POST',
    );
    expect(JSON.parse(String(creation.at(-1)?.[1]?.body)).cardIds).toEqual(['enabled']);
  });

  it('新建大卡片库时可直接关闭今日练习', async () => {
    const fetcher = setup();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) =>
      String(url).endsWith('/anki/decks') ? json({ ...deck(false), id: 'new-deck' }) : original(url, init),
    );
    const done = vi.fn();
    render(<AnkiDialogs state={{ kind: 'deck' }} dashboard={dashboard()} onClose={vi.fn()} onDone={done} />);
    fireEvent.change(screen.getByLabelText('卡片库名称'), { target: { value: '手动 Review 库' } });
    fireEvent.change(screen.getByLabelText('所属分类'), { target: { value: '编程' } });
    fireEvent.click(screen.getByRole('switch', { name: '参与今日练习' }));
    fireEvent.click(screen.getByRole('button', { name: '创建卡片库' }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    const creation = fetcher.mock.calls.find(([url]) => String(url).endsWith('/anki/decks'))!;
    expect(JSON.parse(String(creation[1]?.body))).toMatchObject({
      name: '手动 Review 库',
      dailyPracticeEnabled: false,
    });
  });

  it('云端失败保留原开关状态，重复点击只提交一次，允许重试', async () => {
    let release: (() => void) | undefined;
    const change = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            release = () => reject(new Error('保存失败，请重试'));
          }),
      )
      .mockResolvedValueOnce(undefined);
    render(<AnkiDailyPracticeSwitch enabled label="测试开关" onChange={change} />);
    const toggle = screen.getByRole('switch', { name: '测试开关' });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(change).toHaveBeenCalledTimes(1);
    expect(toggle).toBeDisabled();
    await act(async () => release?.());
    expect(screen.getByRole('alert')).toHaveTextContent('保存失败');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('旧响应缺少开关字段时，库和卡片均默认开启', async () => {
    setup([{ ...deck(), dailyPracticeEnabled: undefined }], [{ ...card(), dailyPracticeEnabled: undefined }]);
    expect((await fetchDashboard()).decks[0].dailyPracticeEnabled).toBe(true);
    expect((await fetchDeckCards('deck1'))[0].dailyPracticeEnabled).toBe(true);
  });
});

describe('关闭开关后的旧试卷恢复', () => {
  it('旧试卷含已关闭卡片时，用当前可练卡片创建新试卷', async () => {
    const enabled = card('enabled');
    const old = paper([card('disabled', false), enabled], 'old-paper');
    const fetcher = setup([deck()], [enabled]);
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) =>
      String(url).includes('/practice-sessions?')
        ? json({ sessions: [{ ...old, items: [] }] })
        : String(url).endsWith('/old-paper')
          ? json({ session: old })
          : original(url, init),
    );
    render(<AnkiReview decks={[deck()]} deckId={null} onExit={vi.fn()} onSessionSettled={vi.fn()} />);
    expect(await screen.findByText('问题enabled')).toBeInTheDocument();
    expect(screen.queryByText('问题disabled')).not.toBeInTheDocument();
    const creation = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(String(creation[1]?.body))).toMatchObject({ fresh: true, cardIds: ['enabled'] });
  });

  it('所有卡片已关闭时不恢复旧试卷，也不创建空试卷', async () => {
    const old = paper([card('disabled', false)]);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url).includes('?') ? json({ sessions: [{ ...old, items: [] }] }) : json({ session: old }),
      );
    vi.stubGlobal('fetch', fetcher);
    const hook = renderHook(() => usePracticePaper('user1'));
    let restored: PracticeSession | null = old;
    await act(async () => {
      restored = await hook.result.current.initialize([], old.scope, false, new AbortController().signal);
    });
    expect(restored).toBeNull();
    expect(hook.result.current.paper).toBeNull();
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});
