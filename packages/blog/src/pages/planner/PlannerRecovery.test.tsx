import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PlannerRecovery } from './PlannerRecovery';
import { emptyPlannerState, parsePlannerState, type MonthlyPlannerState } from './model';
import { plannerTransport } from './api';

const snapshot: MonthlyPlannerState = {
  version: 1,
  months: { '2026-12': [{ id: 'old', text: '待恢复目标', completed: true }] },
};
const user = { id: 'alice', login: 'Alice', name: 'Alice' };
const props = () => ({
  userId: user.id,
  token: '',
  current: emptyPlannerState(),
  revision: 69,
  blocked: false,
  onRestore: vi.fn(),
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('选择历史版本只读预览，预览过期禁止覆盖，重新预览确认后才恢复', async () => {
  const p = props();
  vi.stubEnv('VITE_PLANNER_API_ORIGIN', window.location.origin);
  const fetcher = vi.fn(async (url: string) =>
    Response.json(
      url.endsWith('/history')
        ? { user, entries: [{ revision: 67, updatedAt: '2026-12-21T02:13:58Z', taskCount: 1 }] }
        : { user, planner: { revision: 67, updatedAt: null, state: snapshot } },
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  const ui = render(<PlannerRecovery {...p} />);
  fireEvent.click(screen.getByRole('button', { name: '月计划历史与恢复' }));
  fireEvent.click(await screen.findByRole('button', { name: /第 67 版/ }));
  await screen.findByText('☑ 待恢复目标');
  expect(p.onRestore).not.toHaveBeenCalled();
  ui.rerender(<PlannerRecovery {...p} revision={70} />);
  expect(screen.queryByRole('button', { name: '确认恢复全部月份' })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /第 67 版/ }));
  fireEvent.click(await screen.findByRole('button', { name: '确认恢复全部月份' }));
  expect(p.onRestore).toHaveBeenCalledWith(snapshot, 70);
});

it('JSON 备份即使没有云端历史也能预览，格式错误不写入', async () => {
  const p = props();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ user, entries: [] })),
  );
  render(<PlannerRecovery {...p} />);
  fireEvent.click(screen.getByRole('button', { name: '月计划历史与恢复' }));
  await screen.findByText(/暂无历史版本/);
  const input = screen.getByLabelText('从 JSON 备份预览');
  const choose = (content: string) =>
    fireEvent.change(input, { target: { files: [{ name: 'backup.json', size: 100, text: async () => content }] } });
  choose('{}');
  await screen.findByRole('alert');
  expect(p.onRestore).not.toHaveBeenCalled();
  choose(JSON.stringify(snapshot));
  fireEvent.click(await screen.findByRole('button', { name: '确认恢复全部月份' }));
  expect(p.onRestore).toHaveBeenCalledWith(snapshot, 69);
});

it('恢复请求走独立接口，携带预览账号与版本', async () => {
  const fetcher = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ user, planner: { revision: 70, updatedAt: null, state: snapshot } }),
  );
  vi.stubGlobal('fetch', fetcher);
  await plannerTransport(window.location.origin, '', '/dashboard', parsePlannerState).save(
    { baseRevision: 69, mutationId: 'abc', restoreFor: user.id, state: snapshot },
    new AbortController().signal,
  );
  const [url, opts] = fetcher.mock.calls[0];
  expect(url).toBe(window.location.origin + '/api/v1/planner/restore');
  expect(JSON.parse(String(opts.body))).toEqual({
    baseRevision: 69,
    expectedUserId: user.id,
    mutationId: 'abc',
    state: snapshot,
  });
});
