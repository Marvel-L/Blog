import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PlannerSync from './PlannerSync';
import { plannerDraftKey } from './sync';
import { emptyPlannerState } from './model';

const state = { version: 1 as const, months: { '2026-11': [{ id: 'task', text: '保留目标', completed: false }] } };
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv('VITE_PLANNER_API_ORIGIN', window.location.origin);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 401 })),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('空草稿替换有任务的云端版本前必须明确二次确认', async () => {
  vi.stubEnv('VITE_DEPLOY_TARGET', 'cloud');
  const user = { id: 'alice', login: 'alice', name: 'Alice' };
  const empty = emptyPlannerState();
  localStorage.setItem(
    plannerDraftKey(user.id),
    JSON.stringify({
      state: empty,
      base: { state, revision: 1, updatedAt: null },
      pending: null,
    }),
  );
  const fetcher = vi.fn(async () => Response.json({ user, planner: { state, revision: 2, updatedAt: null } }));
  vi.stubGlobal('fetch', fetcher);
  render(<PlannerSync state={empty} onApply={vi.fn()} user={null} today="2026-11-09" notify={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^云端同步：/ }));
  const choose = await screen.findByRole('button', { name: '保留本地并上传' });
  fireEvent.click(choose);
  expect(screen.getByRole('alert')).toHaveTextContent('清空云端所有月份');
  expect(screen.getByText(/本地 0 条，云端第 2 版有 1 条/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '取消替换' }));
  expect(screen.getByRole('button', { name: '保留本地并上传' })).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.parse(localStorage.getItem(plannerDraftKey(user.id))!).base.revision).toBe(1);
});

it.each(['cloud', 'pages'])('%s 的同步球在 SSR 与首帧只按部署类型预留账号位置', async (target) => {
  vi.stubEnv('VITE_DEPLOY_TARGET', target);
  const ui = <PlannerSync state={state} onApply={vi.fn()} user={null} today="2026-11-09" notify={vi.fn()} />;
  expect(renderToString(ui).includes('planner-sync-float--cloud')).toBe(target === 'cloud');
  render(ui);
  const launcher = screen.getByRole('region', { name: '计划同步' });
  expect(launcher.classList.contains('planner-sync-float--cloud')).toBe(target === 'cloud');
  const orb = screen.getByRole('button', { name: /^云端同步：/ });
  expect(orb).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(orb);
  await waitFor(() => expect(screen.getByRole('region', { name: '云端同步详情' })).toHaveFocus());
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(orb).toHaveFocus();
  expect(screen.queryByRole('region', { name: '云端同步详情' })).not.toBeInTheDocument();
});
