import { act, render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Planner } from './Planner';
import { PLANNER_STORAGE_KEY, type MonthlyPlannerState } from './planner/model';
import type { PlannerSyncUser } from './planner/sync';

vi.mock('@/components/Seo', () => ({ Seo: () => null }));
vi.mock('./planner/PlannerSync', async () => {
  const { useDailyPlanner } = await import('./planner/useDailyPlanner');
  const { DailyPanel } = await import('./planner/DailyPanel');
  return {
    default: function MockPlannerSync({
      onApply,
      user,
      today,
      notify,
    }: {
      onApply: (state: MonthlyPlannerState, user: PlannerSyncUser | null) => void;
      user: PlannerSyncUser | null;
      today: string;
      notify: (message: string, undo?: () => void) => void;
    }) {
      const daily = useDailyPlanner(user);
      return (
        <>
          <section aria-label="测试同步">
            <button
              onClick={() =>
                onApply(
                  { version: 1, months: { '2026-01': [{ id: 'private', text: '账号私有目标', completed: false }] } },
                  { id: 'alice', login: 'alice', name: 'Alice' },
                )
              }
            >
              测试连接
            </button>
            <button onClick={() => onApply(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!), null)}>
              测试退出
            </button>
          </section>
          <DailyPanel key={user?.id ?? 'guest'} daily={daily} today={today} notify={notify} onConnect={() => {}} />
        </>
      );
    },
  };
});
const markdown = '# Monthly Planner\n\n## 2026-01\n\n- [ ] 保留原待办 <!-- id:existing -->\n';
const historicalState: MonthlyPlannerState = {
  version: 1,
  months: {
    '2024-11': [{ id: 'existing', text: '跨年遗留目标', completed: false }],
    '2025-11': [{ id: 'older', text: '前几个月的目标', completed: false, priority: 'high' }],
    '2025-12': [
      { id: 'previous', text: '上个月的目标', completed: false },
      { id: 'finished', text: '往月已完成目标', completed: true },
    ],
    '2026-01': [
      { id: 'existing', text: '保留原待办', completed: false },
      { id: 'current-done', text: '本月已完成目标', completed: true },
    ],
    '2026-02': [{ id: 'future', text: '未来的目标', completed: false }],
  },
};
const dailyTask = {
  id: 'carry',
  text: '昨天没做完的事',
  date: '2026-01-06',
  note: '等确认',
  priority: 'high',
  scheduledFor: null,
  completedOn: null,
};
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-07T12:00:00'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init) => {
      if (String(url).endsWith('/daily')) {
        const mutation = init?.body ? JSON.parse(init.body) : null;
        return Response.json({
          user: { id: 'alice', login: 'alice', name: 'Alice' },
          planner: {
            state: mutation?.state ?? { version: 1, tasks: [dailyTask] },
            revision: mutation ? mutation.baseRevision + 1 : 1,
            updatedAt: null,
          },
        });
      }
      return new Response(markdown);
    }),
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const mount = async () => {
  const view = render(<Planner />);
  // 显式等待异步 mock 工厂，避免冷启动时仅等待已触发的动态导入而漏掉 mock。
  await act(async () => {
    await import('./planner/PlannerSync');
    await vi.dynamicImportSettled();
  });
  await screen.findByRole('button', { name: '测试连接' });
  return view;
};
const mountHistorical = async () => {
  vi.stubEnv('DEV', false);
  localStorage.setItem(PLANNER_STORAGE_KEY, JSON.stringify(historicalState));
  return mount();
};
describe('Planner 工作台', () => {
  it('默认以每日遗留为主视图，月视图作为副栏同屏展示', async () => {
    await mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Planner · 每日遗留与月度目标' })).toHaveClass('sr-only');
    expect(screen.getByRole('region', { name: '每日遗留' })).toBeVisible();
    expect(screen.getByRole('region', { name: '月度目标' })).toBeVisible();
    expect(screen.getByRole('button', { name: '每日遗留' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '月视图' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('选择月份')).toBeVisible();
    expect(screen.queryByText('我的计划')).not.toBeInTheDocument();
    expect(screen.queryByText('把日子，慢慢理顺。')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增目标' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '月视图' }));
    expect(screen.getByRole('button', { name: '月视图' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '每日遗留' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('region', { name: '每日遗留' })).toBeVisible();
    expect(screen.getByRole('region', { name: '月度目标' })).toBeVisible();
    expect(screen.getByLabelText('查看遗留日期')).toBeVisible();
  });
  it('刷新或重新进入页面时恢复上次选中的主视图', async () => {
    let view = await mount();
    for (const [primary, label] of [
      ['monthly', '月视图'],
      ['daily', '每日遗留'],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      view.unmount();
      view = await mount();
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
      expect(view.container.querySelector('.planner-layout')).toHaveAttribute('data-primary', primary);
    }
  });
  it.each([
    ['当日记录', '已完成'],
    ['已完成', '未完成'],
    ['待处理', '全部'],
  ])('刷新后分别恢复日视图「%s」和月视图「%s」，账号切换保持筛选', async (dailyLabel, monthlyLabel) => {
    let view = await mount();
    fireEvent.click(
      within(screen.getByRole('region', { name: '每日遗留' })).getByRole('button', {
        name: new RegExp(`^${dailyLabel}`),
      }),
    );
    fireEvent.click(
      within(screen.getByRole('region', { name: '月度目标' })).getByRole('button', {
        name: new RegExp(`^${monthlyLabel}`),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '月视图' }));
    view.unmount();
    view = await mount();
    expect(
      within(screen.getByRole('region', { name: '每日遗留' })).getByRole('button', {
        name: new RegExp(`^${dailyLabel}`),
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(screen.getByRole('region', { name: '月度目标' })).getByRole('button', {
        name: new RegExp(`^${monthlyLabel}`),
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '月视图' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    expect(
      within(screen.getByRole('region', { name: '每日遗留' })).getByRole('button', {
        name: new RegExp(`^${dailyLabel}`),
      }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
  it('无效的筛选缓存恢复默认值', async () => {
    localStorage.setItem('d-blog-planner-daily-filter-v1', 'invalid');
    localStorage.setItem('d-blog-planner-monthly-filter-v1', 'invalid');
    await mount();
    expect(
      within(screen.getByRole('region', { name: '每日遗留' })).getByRole('button', { name: /^待处理/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(screen.getByRole('region', { name: '月度目标' })).getByRole('button', { name: /^全部/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
  it('本月汇总跨年和多个月的未完成目标，红色标出来源，原月份仍可查看', async () => {
    await mountHistorical();
    const carryover = screen.getByRole('region', { name: '往月目标' });
    expect(within(carryover).getAllByRole('article')).toHaveLength(3);
    expect(within(carryover).getByText('上个月的目标').closest('article')).toHaveClass('is-overdue');
    expect(within(carryover).getByText('2025-12 · 未完成')).toHaveClass('planner-overdue-month');
    expect(within(carryover).getByText('跨年遗留目标')).toBeInTheDocument();
    expect(screen.queryByText('往月已完成目标')).not.toBeInTheDocument();
    expect(screen.queryByText('未来的目标')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '本月完成率' })).toHaveAttribute('aria-valuenow', '50');
    const monthly = screen.getByRole('region', { name: '月度目标' });
    expect(within(monthly).getByRole('button', { name: /^全部/ })).toHaveTextContent('5');
    expect(within(monthly).getByRole('button', { name: /^未完成/ })).toHaveTextContent('4');
    fireEvent.click(within(carryover).getByRole('button', { name: '查看 2025-12 月的目标' }));
    expect(screen.getByLabelText('选择月份')).toHaveValue('2025-12');
    expect(screen.queryByRole('region', { name: '往月目标' })).not.toBeInTheDocument();
    expect(screen.getByText('上个月的目标').closest('article')).toHaveClass('is-overdue');
    expect(screen.getByText('往月已完成目标').closest('article')).toHaveClass('is-completed');
    expect(screen.queryByText('跨年遗留目标')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2026-02' } });
    expect(screen.getByText('未来的目标')).toBeInTheDocument();
    expect(screen.queryByText('上个月的目标')).not.toBeInTheDocument();
  });
  it('本月完成遗留目标后继续展示，完成筛选、刷新和原月份状态一致', async () => {
    let view = await mountHistorical();
    fireEvent.click(screen.getByRole('button', { name: '完成 跨年遗留目标' }));
    expect(screen.getByText('跨年遗留目标').closest('article')).toHaveClass('is-completed');
    expect(screen.getByText('跨年遗留目标').closest('article')).not.toHaveClass('is-overdue');
    expect(screen.getByText('2024-11 · 已完成')).toBeInTheDocument();
    const monthly = screen.getByRole('region', { name: '月度目标' });
    expect(within(monthly).getByRole('button', { name: /^全部/ })).toHaveTextContent('5');
    expect(within(monthly).getByRole('button', { name: /^已完成/ })).toHaveTextContent('2');
    expect(within(monthly).getByRole('button', { name: /^未完成/ })).toHaveTextContent('3');
    fireEvent.click(within(monthly).getByRole('button', { name: /^已完成/ }));
    expect(screen.getByText('跨年遗留目标')).toBeInTheDocument();
    fireEvent.click(within(monthly).getByRole('button', { name: /^未完成/ }));
    expect(screen.queryByText('跨年遗留目标')).not.toBeInTheDocument();
    fireEvent.click(within(monthly).getByRole('button', { name: /^全部/ }));
    expect(screen.getByRole('button', { name: '完成 保留原待办' })).toHaveAttribute('aria-pressed', 'false');
    const saved: MonthlyPlannerState = JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!);
    expect(saved.months['2024-11'][0].completed).toBe(true);
    expect(saved.months['2024-11'][0].completedMonth).toBe('2026-01');
    expect(saved.months['2026-01']).toEqual(historicalState.months['2026-01']);
    view.unmount();
    view = await mount();
    expect(screen.getByRole('button', { name: '取消完成 跨年遗留目标' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2024-11' } });
    expect(screen.getByRole('button', { name: '取消完成 跨年遗留目标' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    fireEvent.click(screen.getByRole('button', { name: '取消完成 跨年遗留目标' }));
    expect(screen.getByText('跨年遗留目标').closest('article')).toHaveClass('is-overdue');
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2024-11'][0]).not.toHaveProperty(
      'completedMonth',
    );
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2024-11' } });
    expect(screen.getByRole('button', { name: '完成 跨年遗留目标' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('之后的月份不混入往月已完成任务，回到实际完成月仍能查看', async () => {
    const view = await mountHistorical();
    fireEvent.click(screen.getByRole('button', { name: '完成 跨年遗留目标' }));
    view.unmount();
    vi.setSystemTime(new Date('2026-02-07T12:00:00'));
    render(<Planner />);
    await screen.findByText('未来的目标');
    expect(screen.queryByText('跨年遗留目标')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2026-01' } });
    expect(screen.getByRole('button', { name: '取消完成 跨年遗留目标' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('上个月的目标')).not.toBeInTheDocument();
  });
  it('整理已完成涵盖本月完成的往月任务，撤销恢复来源与完成月份', async () => {
    await mountHistorical();
    fireEvent.click(screen.getByRole('button', { name: '完成 跨年遗留目标' }));
    fireEvent.click(screen.getByRole('button', { name: '整理已完成' }));
    expect(screen.queryByText('跨年遗留目标')).not.toBeInTheDocument();
    expect(screen.queryByText('本月已完成目标')).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2024-11']).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.getByRole('button', { name: '取消完成 跨年遗留目标' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('本月已完成目标')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2024-11'][0].completedMonth).toBe('2026-01');
  });
  it('遗留目标参与搜索、筛选和排序，编辑删除及跨月撤销均更新原任务', async () => {
    await mountHistorical();
    const monthly = screen.getByRole('region', { name: '月度目标' });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '跨年' } });
    expect(screen.getByText('跨年遗留目标')).toBeInTheDocument();
    expect(screen.queryByText('上个月的目标')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(within(monthly).getByRole('button', { name: /^已完成/ }));
    expect(screen.getByText('本月已完成目标')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '往月目标' })).not.toBeInTheDocument();
    fireEvent.click(within(monthly).getByRole('button', { name: /^未完成/ }));
    fireEvent.change(screen.getByLabelText('目标排序'), { target: { value: 'priority' } });
    expect(within(screen.getByRole('region', { name: '往月目标' })).getAllByRole('article')[0]).toHaveTextContent(
      '前几个月的目标',
    );
    fireEvent.click(screen.getByRole('button', { name: '编辑 上个月的目标' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('任务名称'), {
      target: { value: '上个月的目标已修改' },
    });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存任务' }));
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2025-12'][0].text).toBe('上个月的目标已修改');
    fireEvent.click(screen.getByRole('button', { name: '编辑 上个月的目标已修改' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }));
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2026-02' } });
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.queryByText('上个月的目标已修改')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    expect(screen.getByText('上个月的目标已修改')).toBeInTheDocument();
    const saved: MonthlyPlannerState = JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!);
    expect(saved.months['2025-12']).toHaveLength(2);
    expect(saved.months['2026-01']).toEqual(historicalState.months['2026-01']);
    expect(saved.months['2026-02']).toEqual(historicalState.months['2026-02']);
  });
  it('月视图与每日日期独立，主副切换保留日期、筛选和搜索', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText('查看遗留日期'), { target: { value: '2026-01-08' } });
    fireEvent.click(screen.getByRole('button', { name: /当日记录/ }));
    fireEvent.click(screen.getByRole('button', { name: '月视图' }));
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '2025-12' } });
    fireEvent.click(screen.getByRole('button', { name: '每日遗留' }));
    expect(screen.getByLabelText('查看遗留日期')).toHaveValue('2026-01-08');
    expect(screen.getByRole('button', { name: /当日记录/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '月视图' }));
    expect(screen.getByLabelText('选择月份')).toHaveValue('2025-12');
    fireEvent.click(screen.getByRole('button', { name: '下个月' }));
    expect(screen.getByLabelText('选择月份')).toHaveValue('2026-01');
    expect(screen.getByRole('button', { name: '保留原待办' })).toBeVisible();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '保留' } });
    fireEvent.click(screen.getByRole('button', { name: '每日遗留' }));
    fireEvent.click(screen.getByRole('button', { name: '月视图' }));
    expect(screen.getByRole('searchbox')).toHaveValue('保留');
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '1970-01' } });
    expect(screen.getByRole('button', { name: '上个月' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('选择月份'), { target: { value: '9999-12' } });
    expect(screen.getByRole('button', { name: '下个月' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    expect(screen.getByLabelText('选择月份')).toHaveValue('2026-01');
  });
  it('明确编辑本机目标后才写入项目 Markdown', async () => {
    await mount();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    fireEvent.change(screen.getByRole('textbox', { name: '新增月度待办' }), { target: { value: '本机目标' } });
    fireEvent.click(screen.getByRole('button', { name: '添加' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const writes = vi
      .mocked(fetch)
      .mock.calls.filter(([url, init]) => String(url).includes('monthly-planner.md') && init?.method === 'PUT');
    expect(writes).toHaveLength(1);
    expect(writes[0][1]?.body).toContain('- [ ] 本机目标');
  });
  it('载入和退出账号只恢复本机视图，不把未编辑的项目模板回写', async () => {
    await mount();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '测试退出' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url, init]) => String(url).includes('monthly-planner.md') && init?.method === 'PUT'),
    ).toBe(false);
    expect(screen.getByText('保留原待办')).toBeInTheDocument();
  });
  it('静态页面刷新保留匿名计划，不被项目空模板覆盖', async () => {
    vi.stubEnv('DEV', false);
    localStorage.setItem(
      PLANNER_STORAGE_KEY,
      JSON.stringify({ version: 1, months: { '2026-01': [{ id: 'local', text: '自己的计划', completed: false }] } }),
    );
    render(<Planner />);
    await screen.findByText('自己的计划');
    expect(screen.queryByText('保留原待办')).not.toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init?.method !== 'PUT')).toBe(true);
  });
  it('真实目标 CRUD、优先级、搜索与撤销，进度只统计月度目标', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: '完成 保留原待办' }));
    expect(screen.getByRole('progressbar', { name: '本月完成率' })).toHaveAttribute('aria-valuenow', '100');
    fireEvent.change(screen.getByRole('textbox', { name: '新增月度待办' }), { target: { value: '学习新知识' } });
    fireEvent.click(screen.getByRole('button', { name: '添加' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑 学习新知识' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('任务名称'), { target: { value: '学习新知识' } });
    fireEvent.change(within(dialog).getByLabelText('分类'), { target: { value: 'learning' } });
    fireEvent.change(within(dialog).getByLabelText('优先级'), { target: { value: 'high' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存任务' }));
    expect(screen.getByRole('progressbar', { name: '本月完成率' })).toHaveAttribute('aria-valuenow', '50');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '学习' } });
    expect(screen.queryByText('保留原待办')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '编辑 学习新知识' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '删除' }));
    expect(screen.queryByText('学习新知识')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(screen.getByText('学习新知识')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2026-01'][1]).toMatchObject({
      category: 'learning',
      priority: 'high',
    });
  });
  it('连接后不把私有目标写入公共 Markdown/缓存，每日遗留支持排期与完成，退出清空', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));
    await screen.findByText('昨天没做完的事');
    expect(JSON.parse(localStorage.getItem(PLANNER_STORAGE_KEY)!).months['2026-01'][0].text).toBe('保留原待办');
    const panel = screen.getByRole('region', { name: '每日遗留' });
    fireEvent.click(within(panel).getByRole('button', { name: '明天' }));
    expect(screen.getByText('安排于 01-08')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: '完成' }));
    expect(screen.queryByText('昨天没做完的事')).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /已完成/ }));
    expect(screen.getByText('昨天没做完的事')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([url, init]) => String(url).endsWith('/daily') && init?.method === 'PUT'),
      ).toBe(true),
    );
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url, init]) => String(url).includes('monthly-planner.md') && init?.method === 'PUT'),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '测试退出' }));
    expect(screen.queryByText('昨天没做完的事')).not.toBeInTheDocument();
    expect(screen.getByText('保留原待办')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: '每日遗留' })).getByRole('button', { name: '记录一条遗留' }),
    ).toBeDisabled();
  });
  it('加载失败时读取本机缓存并如实提示', async () => {
    localStorage.setItem(
      PLANNER_STORAGE_KEY,
      JSON.stringify({ version: 1, months: { '2026-01': [{ id: 'cached', text: '缓存目标', completed: false }] } }),
    );
    vi.mocked(fetch).mockRejectedValue(new Error('网络断开'));
    render(<Planner />);
    await screen.findByText('缓存目标');
    expect(screen.getByText('项目 Markdown 读取失败，已使用浏览器缓存。')).toBeInTheDocument();
  });
  it('SSR 首帧确定且不发起账号、日期或文件读写', () => {
    localStorage.setItem('d-blog-planner-view-v1', 'monthly');
    localStorage.setItem('d-blog-planner-daily-filter-v1', 'recorded');
    localStorage.setItem('d-blog-planner-monthly-filter-v1', 'done');
    const readStorage = vi.spyOn(Storage.prototype, 'getItem');
    const writeStorage = vi.spyOn(Storage.prototype, 'setItem');
    const first = renderToString(<Planner />);
    const headings = new DOMParser().parseFromString(first, 'text/html').querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Planner · 每日遗留与月度目标');
    expect(headings[0].classList.contains('sr-only')).toBe(true);
    vi.setSystemTime(new Date('2030-12-31T23:59:59'));
    expect(renderToString(<Planner />)).toBe(first);
    expect(first).toContain('每日遗留');
    expect(first).toContain('月视图');
    expect(first).not.toContain('把日子，慢慢理顺。');
    expect(fetch).not.toHaveBeenCalled();
    expect(readStorage).not.toHaveBeenCalled();
    expect(writeStorage).not.toHaveBeenCalled();
  });
});
