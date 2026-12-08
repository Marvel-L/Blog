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
  expect(folder).toHaveTextContent(/^面试$/);
  expect(folder).toHaveAttribute('title', '面试 · 0 篇');
  const bag = new Map<string, string>();
  const dataTransfer = {
    get types() {
      return [...bag.keys()];
    },
    setData: (type: string, id: string) => bag.set(type, id),
    getData: (type: string) => bag.get(type),
  };
  const rootGrid = screen.getByRole('list', { name: '根目录' });
  expect(rootGrid).toContainElement(folder);
  expect(within(rootGrid).queryByRole('button', { name: '打开 Package：未归类' })).not.toBeInTheDocument();
  const source = within(rootGrid).getByRole('button', { name: '方案' }).closest('[draggable="true"]')!;
  fireEvent.dragStart(source, { dataTransfer });
  expect([...bag.values()]).toEqual([doc.id]);
  expect(fireEvent.dragOver(folder, { dataTransfer })).toBe(false);
  expect(folder.closest('li')).toHaveClass('is-drop');
  fireEvent.drop(folder, { dataTransfer });
  const updatedFolder = screen.getByRole('button', { name: '打开 Package：面试' });
  expect(updatedFolder).toHaveAttribute('title', '面试 · 1 篇');
  expect(screen.queryByRole('button', { name: '方案' })).not.toBeInTheDocument();
  fireEvent.click(updatedFolder);
  const directory = () => within(screen.getByRole('region', { name: '定稿目录' }));
  expect(directory().getByRole('heading', { name: '面试' })).toBeInTheDocument();
  fireEvent.click(directory().getByRole('button', { name: '方案' }));
  expect(screen.getByText('正文：方案')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: '定稿目录' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '返回目录' }));
  fireEvent.change(directory().getByLabelText('移动「方案」'), { target: { value: 'p' } });
  expect(directory().getByText(/这个文件夹还没有文章/)).toBeInTheDocument();
  fireEvent.click(directory().getByRole('button', { name: '全部 Package' }));
  expect(
    within(directory().getByRole('list', { name: '根目录' })).getByRole('button', { name: '方案' }),
  ).toBeInTheDocument();
});
it('previews real article text without opening the editor or loading embedded images', () => {
  // jsdom has no native top layer. Shim only the dialog instance's open/close methods.
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((name, options) => {
    const el = create(name, options);
    if (el instanceof HTMLDialogElement && !el.showModal) {
      el.showModal = () => {
        el.open = true;
      };
      el.close = () => {
        el.open = false;
      };
    }
    return el;
  });
  const doc = newDocument('项目草稿');
  doc.content.markdown = '# 复盘\n\n**交付计划**与复验。\n\n![架构](https://example.com/diagram.png)';
  mount({ version: 2, documents: [doc] }, '/resume?package=');
  const tile = screen.getByRole('button', { name: '项目草稿' });
  expect(tile).toHaveTextContent('交付计划与复验。');
  expect(tile.querySelector('img')).toBeNull();
  tile.focus();
  fireEvent.keyDown(tile, { key: ' ' });
  const preview = screen.getByRole('dialog', { name: '快速预览：项目草稿' });
  expect(preview).toHaveTextContent('复盘');
  expect(preview.querySelector('img')).toBeNull();
  expect(screen.queryByText('正文：项目草稿')).toBeNull();
  fireEvent.click(within(preview).getByRole('button', { name: '关闭预览' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(tile).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '快速预览「项目草稿」' }));
  fireEvent.click(screen.getByRole('button', { name: '打开文章' }));
  expect(screen.getByText('正文：项目草稿')).toBeInTheDocument();
});

it('resolves a document link to its directory and preserves a pending comment when navigation is declined', () => {
  const doc = { ...newDocument('甲'), packageName: 'A' };
  const other = { ...newDocument('乙'), packageName: 'B' };
  mount({ version: 2, documents: [doc, other], packages: ['A', 'B', '空目录'] }, `/resume?document=${doc.id}`);
  const trigger = screen.getByRole('button', { name: '切换文章' });
  const panel = () => within(screen.getByRole('region', { name: '选择文章' }));
  expect(trigger).toHaveTextContent('甲');
  fireEvent.click(screen.getByRole('button', { name: '写评论' }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '返回目录' }));
  expect(screen.getByText('正文：甲')).toBeInTheDocument();
  confirm.mockClear();
  fireEvent.click(trigger);
  fireEvent.click(panel().getByRole('button', { name: '打开 Package：空目录' }));
  expect(panel().getByText('这里还没有文章。')).toBeInTheDocument();
  fireEvent.click(panel().getByRole('button', { name: '返回根目录' }));
  fireEvent.click(panel().getByRole('button', { name: '打开 Package：B' }));
  expect(confirm).not.toHaveBeenCalled();
  expect(panel().queryByRole('button', { name: '甲' })).not.toBeInTheDocument();
  fireEvent.click(panel().getByRole('button', { name: '乙' }));
  expect(screen.getByText('正文：甲')).toBeInTheDocument();
  expect(panel().getByRole('button', { name: '乙' })).toBeInTheDocument();
  confirm.mockReturnValue(true);
  fireEvent.click(panel().getByRole('button', { name: '乙' }));
  expect(screen.queryByRole('region', { name: '选择文章' })).not.toBeInTheDocument();
  expect(screen.getByText('正文：乙')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '返回目录' }));
  expect(screen.getByRole('heading', { name: 'B' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '新建定稿' }));
  fireEvent.change(screen.getByLabelText('新定稿名称'), { target: { value: '同组新稿' } });
  fireEvent.click(screen.getByRole('button', { name: '创建' }));
  fireEvent.click(screen.getByRole('button', { name: '切换文章' }));
  fireEvent.click(panel().getByRole('button', { name: '打开 Package：B' }));
  expect(panel().getByRole('button', { name: '同组新稿' })).toHaveAttribute('aria-current', 'true');
  expect(screen.getByText('正文：同组新稿')).toBeInTheDocument();
});
