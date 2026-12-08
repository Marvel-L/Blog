import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import Drafts from './DraftLibrary';
import { newDocument } from './library';
import { type DraftLibrary } from './model';

function mount(initial: DraftLibrary, entry = '/resume') {
  function Library() {
    const [value, setValue] = useState(initial);
    return (
      <Drafts library={value} onChange={setValue}>
        {(doc, _update, pending) => (
          <div>
            正文：{doc.title}
            <button onClick={() => pending(true)}>写评论</button>
          </div>
        )}
      </Drafts>
    );
  }
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Library />
    </MemoryRouter>,
  );
}
afterEach(() => vi.restoreAllMocks());
it('creates empty folders, drops an article into one, browses it, and moves it back without drag', () => {
  const doc = newDocument('方案');
  mount({ version: 2, documents: [doc] });
  fireEvent.click(screen.getByRole('button', { name: '新建 Package' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Package 名称' }), { target: { value: ' 面试 ' } });
  fireEvent.click(screen.getByRole('button', { name: '创建 Package' }));
  const folder = screen.getByRole('button', { name: '打开 Package：面试' });
  expect(folder).toHaveTextContent('0 篇');
  const bag = new Map<string, string>();
  const dataTransfer = {
    get types() {
      return [...bag.keys()];
    },
    setData: (type: string, id: string) => bag.set(type, id),
    getData: (type: string) => bag.get(type),
  };
  const source = screen.getByRole('button', { name: '方案' }).closest('[draggable="true"]')!;
  fireEvent.dragStart(source, { dataTransfer });
  expect([...bag.values()]).toEqual([doc.id]);
  expect(fireEvent.dragOver(folder, { dataTransfer })).toBe(false);
  expect(folder.closest('li')).toHaveClass('is-drop');
  fireEvent.drop(folder, { dataTransfer });
  const updatedFolder = screen.getByRole('button', { name: '打开 Package：面试' });
  expect(updatedFolder).toHaveTextContent('1 篇');
  expect(screen.queryByRole('button', { name: '方案' })).not.toBeInTheDocument();
  fireEvent.doubleClick(updatedFolder);
  const explorer = within(screen.getByRole('region', { name: '定稿目录' }));
  expect(explorer.getByRole('heading', { name: '面试' })).toBeInTheDocument();
  fireEvent.click(explorer.getByRole('button', { name: '方案' }));
  expect(screen.getByText('正文：方案')).toBeInTheDocument();
  fireEvent.change(explorer.getByLabelText('移动「方案」'), { target: { value: '/root' } });
  expect(explorer.getByText(/这个 Package 还没有文章/)).toBeInTheDocument();
  fireEvent.click(explorer.getByRole('button', { name: '返回根目录' }));
  expect(explorer.getByRole('button', { name: '方案' })).toBeInTheDocument();
});
it('resolves a document link to its directory and preserves a pending comment when navigation is declined', () => {
  const doc = { ...newDocument('甲'), packageName: 'A' };
  mount({ version: 2, documents: [doc, newDocument('乙')], packages: ['A', 'B'] }, `/resume?document=${doc.id}`);
  expect(screen.getByRole('heading', { name: 'A' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '写评论' }));
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '返回根目录' }));
  expect(screen.getByText('正文：甲')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('移动「甲」'), { target: { value: 'p:B' } });
  expect(screen.getByRole('heading', { name: 'A' })).toBeInTheDocument();
  vi.mocked(window.confirm).mockReturnValue(true);
  fireEvent.change(screen.getByLabelText('移动「甲」'), { target: { value: 'p:B' } });
  fireEvent.click(screen.getByRole('button', { name: '返回根目录' }));
  fireEvent.click(screen.getByRole('button', { name: '进入 B' }));
  expect(screen.getByRole('button', { name: '甲' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '新建定稿' }));
  fireEvent.change(screen.getByLabelText('新定稿名称'), { target: { value: '同组新稿' } });
  fireEvent.click(screen.getByRole('button', { name: '创建' }));
  expect(screen.getByRole('heading', { name: 'B' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '同组新稿' })).toBeInTheDocument();
});
