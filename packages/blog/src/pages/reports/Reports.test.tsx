import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Reports from './Reports';
import { CloudError } from '@/cloud/api';
import type { ReportResponse } from './model';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/cloud/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/cloud/api')>()),
  cloudRequest: request,
}));
vi.mock('@/components/Seo', () => ({ Seo: () => null }));
vi.mock('@/utils/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('../../../../../generated/repository-activity.json', () => ({
  default: {
    version: 1,
    head: '1'.repeat(40),
    complete: true,
    reason: '',
    entries: [
      {
        id: 'repo:one',
        metric: 'repo.committed',
        date: '2026-12-10',
        title: '真实仓库提交',
        href: `https://github.com/Marvel-L/Blog/commit/${'1'.repeat(40)}`,
        precision: 'day',
        historical: false,
      },
    ],
  },
}));

function response(period: 'week' | 'month' | 'year' = 'week', anchor = '2026-12-10', owner = false): ReportResponse {
  return {
    user: { id: owner ? 'owner' : 'alice', login: owner ? 'GzzhM' : 'alice', name: '账号' },
    report: {
      period,
      anchor,
      start: period === 'week' ? '2026-12-07' : period === 'month' ? '2026-12-01' : '2026-01-01',
      end: period === 'week' ? '2026-12-13' : '2026-12-31',
      today: '2026-12-10',
      timeZone: 'Asia/Shanghai',
      trackingSince: '2026-12-10T01:00:00Z',
      repositoryOwner: owner,
      metrics: { 'planner_daily.created': 1, 'planner_daily.completed': 1, 'drafts.edited': 1 },
      buckets: [
        {
          date: period === 'year' ? '2026-12' : '2026-12-10',
          metrics: { 'planner_daily.created': 1, 'planner_daily.completed': 1, 'drafts.edited': 1 },
        },
      ],
      entries: [
        {
          id: 'task',
          metric: 'planner_daily.completed',
          date: '2026-12-10',
          precision: 'day',
          title: '完成报告功能',
          href: '/planner',
          historical: false,
        },
        {
          id: 'draft',
          metric: 'drafts.edited',
          date: '2026-12-10',
          precision: 'day',
          title: '面试定稿',
          href: '/resume',
          historical: false,
        },
      ],
      detailTotal: 2,
      activeDates: ['2026-12-10'],
    },
  };
}
const page = (path = '/reports') => (
  <MemoryRouter initialEntries={[path]}>
    <Reports />
  </MemoryRouter>
);
beforeEach(() => {
  localStorage.clear();
  request.mockReset();
  request.mockImplementation(async (path: string) => {
    const query = new URL(`https://blog.example.com${path}`).searchParams;
    return response((query.get('period') ?? 'week') as 'week' | 'month' | 'year', query.get('date') ?? '2026-12-10');
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
describe('report page', () => {
  it('renders a deterministic loading frame on the server', () => {
    expect(renderToString(page())).toContain('正在整理报告');
    expect(request).not.toHaveBeenCalled();
  });
  it('restores a saved period and persists switching to the annual report', async () => {
    localStorage.setItem('d-blog-report-selection-v1', JSON.stringify({ period: 'month', date: '2026-12-10' }));
    render(page());
    await screen.findByRole('heading', { name: 'Planner' });
    expect(screen.getByRole('button', { name: '月报' })).toHaveAttribute('aria-pressed', 'true');
    expect(request.mock.calls.every(([path]) => path.includes('period=month'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '年报' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '年报' })).toHaveAttribute('aria-pressed', 'true'));
    expect(localStorage.getItem('d-blog-report-selection-v1')).toContain('"period":"year"');
    expect(screen.getByRole('spinbutton', { name: '报告年份' })).toHaveValue(2026);
  });
  it('filters actual entries by dimension and search and copies the report', async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
    render(page('/reports?period=week&date=2026-12-10'));
    await screen.findByRole('heading', { name: 'Planner' });
    fireEvent.change(screen.getByRole('combobox', { name: '选择统计模块' }), { target: { value: 'drafts' } });
    fireEvent.click(screen.getByText('查看本模块明细'));
    expect(screen.queryByText('完成报告功能')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '搜索活动明细' }), { target: { value: '无匹配' } });
    expect(screen.getByText('没有匹配的活动记录')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await screen.findByText('报告已复制');
    expect(copy.mock.calls[0][0]).toContain('每日任务完成：1');
    expect(copy.mock.calls[0][0]).toContain('面试定稿');
  });
  it('uses server ownership to merge repository commits', async () => {
    request.mockResolvedValue(response('week', '2026-12-10', true));
    render(page());
    await screen.findByRole('heading', { name: 'Planner' });
    fireEvent.change(screen.getByRole('combobox', { name: '选择统计模块' }), { target: { value: 'repo' } });
    fireEvent.click(screen.getByText('查看本模块明细'));
    await screen.findByText('真实仓库提交');
    expect(screen.getByRole('link', { name: '真实仓库提交' })).toHaveAttribute(
      'href',
      expect.stringContaining('/commit/'),
    );
    expect(screen.getByRole('button', { name: '2026-12-10：1 次操作' })).toBeInTheDocument();
  });
  it('clears private content when the account changes and ignores a late response', async () => {
    let resolveOld: ((value: ReportResponse) => void) | undefined;
    request.mockImplementationOnce(
      () =>
        new Promise<ReportResponse>((resolve) => {
          resolveOld = resolve;
        }),
    );
    render(page());
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    request.mockRejectedValue(new CloudError(401, '', '登录失效'));
    act(() => window.dispatchEvent(new Event('dblog-account-change')));
    await screen.findByText('登录后查看你的周报、月报和年报');
    await act(async () => {
      resolveOld?.(response());
    });
    expect(screen.queryByText('面试定稿')).not.toBeInTheDocument();
  });
  it('shows a service failure and recovers after retry', async () => {
    request.mockRejectedValueOnce(new Error('云端服务不可用'));
    render(page());
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
    await screen.findByRole('heading', { name: 'Planner' });
  });
  it('turns one module at a time and ends with an accurate full summary', async () => {
    render(page());
    await screen.findByRole('heading', { name: 'Planner' });
    expect(screen.queryByRole('heading', { name: '定稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '本期总结' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上一模块' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '2026-12-10：2 次操作' })).toBeInTheDocument();
    const calls = request.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '下一模块' }));
    expect(screen.getByRole('heading', { name: '定稿' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Planner' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(calls);
    fireEvent.change(screen.getByRole('combobox', { name: '选择统计模块' }), { target: { value: 'summary' } });
    expect(screen.getByRole('heading', { name: '本期总结' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '全部模块汇总' })).toBeInTheDocument();
    expect(screen.getByText('计划推进：新增 1 项任务，完成 1 项。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下一模块' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Planner' }));
    expect(screen.getByRole('heading', { name: 'Planner' })).toBeInTheDocument();
  });
  it('supports keyboard and touch paging and persists the module per account', async () => {
    const { container, unmount } = render(page());
    await screen.findByRole('heading', { name: 'Planner' });
    fireEvent.keyDown(screen.getByRole('region', { name: '按模块阅读报告' }), { key: 'ArrowRight' });
    expect(screen.getByRole('heading', { name: '定稿' })).toBeInTheDocument();
    expect(localStorage.getItem('d-blog-report-module-v1:alice')).toBe('drafts');
    const reading = container.querySelector('.report-reading')!;
    fireEvent.touchStart(reading, { touches: [{ clientX: 280, clientY: 100 }] });
    fireEvent.touchEnd(reading, { changedTouches: [{ clientX: 100, clientY: 105 }] });
    expect(screen.getByRole('heading', { name: 'Trend' })).toBeInTheDocument();
    fireEvent.touchStart(reading, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(reading, { changedTouches: [{ clientX: 120, clientY: 260 }] });
    expect(screen.getByRole('heading', { name: 'Trend' })).toBeInTheDocument();
    unmount();
    render(page());
    await screen.findByRole('heading', { name: 'Trend' });
  });
  it('keeps details folded and reveals only five entries at a time', async () => {
    const data = response();
    data.report.metrics['drafts.edited'] = 12;
    data.report.entries = Array.from({ length: 12 }, (_, index) => ({
      ...data.report.entries[1],
      id: `draft-${index}`,
      title: `定稿 ${index}`,
    }));
    data.report.detailTotal = 12;
    request.mockResolvedValue(data);
    render(page());
    await screen.findByRole('heading', { name: 'Planner' });
    fireEvent.change(screen.getByRole('combobox', { name: '选择统计模块' }), { target: { value: 'drafts' } });
    expect(screen.getByText('查看本模块明细').closest('details')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('查看本模块明细'));
    expect(screen.getByText('查看本模块明细').closest('details')).toHaveAttribute('open');
    expect(screen.getAllByRole('link', { name: /^定稿 \d/ })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: /再看 5 条/ }));
    expect(screen.getAllByRole('link', { name: /^定稿 \d/ })).toHaveLength(10);
    fireEvent.keyDown(screen.getByRole('textbox', { name: '搜索活动明细' }), { key: 'ArrowRight' });
    expect(screen.getByRole('heading', { name: '定稿' })).toBeInTheDocument();
  });
});
