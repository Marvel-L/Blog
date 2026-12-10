import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyPanel } from './DailyPanel';
import { guestDaily } from './daily-guest';
import type { DailyPlannerState, DailyTask } from './daily-model';

const day = '2026-01-07';
const task = (id: string, fields: Partial<DailyTask> = {}): DailyTask => ({
  id,
  text: id,
  date: day,
  note: '',
  priority: 'normal',
  scheduledFor: null,
  completedOn: null,
  ...fields,
});

const mount = (tasks: DailyTask[]) => {
  function Harness() {
    const [state, edit] = useState<DailyPlannerState>({ version: 1, tasks });
    return (
      <DailyPanel
        daily={{
          ...guestDaily,
          state,
          edit,
          view: { ...guestDaily.view, user: { id: 'alice', login: 'alice', name: 'Alice' } },
        }}
        today={day}
        onConnect={vi.fn()}
        notify={vi.fn()}
      />
    );
  }
  return render(<Harness />);
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('日视图任务标题与历史遗留', () => {
  it('将标准和反向括号链接显示为可点击文字，保留周围普通文字和复杂 URL', () => {
    mount([
      task('links', {
        text: '阅读 [设计文档](https://example.com/a_(b)?q=1#section "文档") 和 (旧链接)[https://example.com/old]',
      }),
    ]);
    const standard = screen.getByRole('link', { name: '设计文档' });
    expect(standard).toHaveAttribute('href', 'https://example.com/a_(b)?q=1#section');
    expect(standard).toHaveAttribute('target', '_blank');
    expect(standard).toHaveAttribute('rel', 'noopener noreferrer');
    expect(standard.closest('button')).toBeNull();
    expect(screen.getByRole('link', { name: '旧链接' })).toHaveAttribute('href', 'https://example.com/old');
    expect(screen.getByRole('button', { name: '阅读' })).toBeInTheDocument();
    expect(standard.closest('.planner-task-title')).toHaveTextContent('阅读 设计文档 和 旧链接');
    expect(standard.closest('.planner-task-title')).not.toHaveTextContent('https://');
    fireEvent.click(standard);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('纯链接任务仍可编辑原始名称，保存后继续显示链接文字', () => {
    const text = '[设计文档](https://example.com/docs)';
    mount([task('link-only', { text })]);
    fireEvent.click(screen.getByRole('button', { name: `编辑 ${text}` }));
    expect(screen.getByLabelText('任务名称')).toHaveValue(text);
    fireEvent.change(screen.getByLabelText('任务名称'), {
      target: { value: '(更新文档)[https://example.com/updated]' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存任务' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '更新文档' })).toHaveAttribute('href', 'https://example.com/updated');
    fireEvent.click(screen.getByRole('button', { name: '编辑 (更新文档)[https://example.com/updated]' }));
    expect(screen.getByLabelText('任务名称')).toHaveValue('(更新文档)[https://example.com/updated]');
  });

  it('不将危险协议、代码中的链接或普通括号内容转换为链接，普通标题仍可编辑', () => {
    const text = '[危险](javascript:alert(1)) `[代码](https://example.com)` (备注)[待确认]';
    mount([task('plain', { text })]);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: text }));
    expect(screen.getByLabelText('任务名称')).toHaveValue(text);
  });

  it('历史遗留优先于当天高优先级任务，组内保留优先级和来源日期排序', () => {
    const view = mount([
      task('当天优先', { priority: 'high' }),
      task('昨天普通', { date: '2026-01-06' }),
      task('未来任务', { date: '2026-01-08' }),
      task('历史优先', { date: '2025-12-31', priority: 'high' }),
      task('当天普通'),
      task('更早普通', { date: '2026-01-05' }),
      task('历史已完成', { date: '2026-01-04', completedOn: day }),
    ]);
    expect(
      within(screen.getByRole('region', { name: '每日遗留' }))
        .getAllByRole('article')
        .map((article) => article.querySelector('.planner-task-title')?.textContent),
    ).toEqual(['历史优先', '更早普通', '昨天普通', '当天优先', '当天普通']);
    expect(screen.getByText('历史优先').closest('article')).toHaveClass('is-overdue');
    expect(screen.getByText('遗留自 12-31')).toHaveClass('planner-overdue-date');
    expect(screen.getByText('当天优先').closest('article')).not.toHaveClass('is-overdue');

    fireEvent.change(screen.getByLabelText('查看遗留日期'), { target: { value: '2026-01-06' } });
    expect(screen.getByText('昨天普通').closest('article')).not.toHaveClass('is-overdue');
    expect(screen.queryByText('当天优先')).not.toBeInTheDocument();
    expect(view.container.querySelectorAll('.is-overdue')).toHaveLength(2);
  });

  it('完成历史任务后显示完成样式，撤销完成后恢复红色遗留', () => {
    mount([task('历史任务', { date: '2026-01-06', text: '[历史任务](https://example.com/history)' })]);
    expect(screen.getByRole('link', { name: '历史任务' }).closest('article')).toHaveClass('is-overdue');
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(screen.queryByRole('link', { name: '历史任务' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^已完成/ }));
    const completed = screen.getByRole('link', { name: '历史任务' }).closest('article');
    expect(completed).toHaveClass('is-completed');
    expect(completed).not.toHaveClass('is-overdue');
    expect(screen.getByText('遗留自 01-06')).not.toHaveClass('planner-overdue-date');
    fireEvent.click(screen.getByRole('button', { name: '撤销完成' }));
    fireEvent.click(screen.getByRole('button', { name: /^待处理/ }));
    expect(screen.getByRole('link', { name: '历史任务' }).closest('article')).toHaveClass('is-overdue');
  });
});
