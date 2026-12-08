import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Eye, FolderPlus, Search, X } from 'lucide-react';
import { stripMarkdown } from '@/utils/markdownText';
import { MAX_PACKAGES, MAX_PACKAGE_NAME, validPackageName, type DraftDocument, type DraftLibrary } from './model';

const DRAG_TYPE = 'application/x-dblog-draft';
const folderLabel = (name: string) => name || '根目录';
// Plain text only: previews neither mount the editor nor fetch resources embedded in a private article.
function excerpt(markdown: string, limit: number) {
  return stripMarkdown(
    markdown
      .slice(0, limit * 4)
      .replace(/^\s*```[^\n]*$/gm, '')
      .replace(/<\/(?:p|div|h[1-6]|li|tr)>|<br\s*\/?>/gi, '\n'),
  ).slice(0, limit);
}
const PaperIcon = memo(function PaperIcon({ doc }: { doc: DraftDocument }) {
  const summary = excerpt(doc.content.markdown, 240);
  const lines = summary.split(/\n+/).filter(Boolean);
  const hasHeading = lines.length > 1 && lines[0].length <= 36;
  return (
    <span className="finder-paper" aria-hidden="true">
      <span className="finder-paper-head">{hasHeading ? lines[0] : doc.title}</span>
      <span className="finder-paper-text">{(hasHeading ? lines.slice(1).join('\n') : summary) || '空白定稿'}</span>
    </span>
  );
});
function QuickLook({ doc, close, open }: { doc: DraftDocument; close: () => void; open: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const text = useMemo(() => excerpt(doc.content.markdown, 3000), [doc.content.markdown]);
  return (
    <dialog
      className="finder-look"
      aria-label={`快速预览：${doc.title}`}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      onKeyDown={(e) => {
        if (e.key === ' ' && e.target === ref.current) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div>
        <header>
          <span>快速预览</span>
          <button type="button" aria-label="关闭预览" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <article>
          <h2>{doc.title}</h2>
          <p>{text || '这篇定稿还没有正文。'}</p>
        </article>
        <footer>
          <button className="resume-button" type="button" onClick={open}>
            打开文章
          </button>
        </footer>
      </div>
    </dialog>
  );
}

export default function DraftExplorer({
  library,
  folder,
  newFile,
  createForm,
  openFolder,
  openDoc,
  createFolder,
  move,
}: {
  library: DraftLibrary;
  folder?: string;
  newFile: React.ReactNode;
  createForm: React.ReactNode;
  openFolder: (name?: string) => void;
  openDoc: (doc: DraftDocument) => void;
  createFolder: (name: string) => void;
  move: (doc: DraftDocument, name?: string) => boolean;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, DraftDocument[]>([
      ['', []],
      ...(library.packages ?? []).map((name): [string, DraftDocument[]] => [name, []]),
    ]);
    for (const item of library.documents) map.get(item.packageName ?? '')?.push(item);
    return map;
  }, [library.documents, library.packages]);
  const shelf = folder === undefined;
  const rootFiles = groups.get('') ?? [];
  const articles = shelf ? library.documents : (groups.get(folder) ?? []);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [over, setOver] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [lookId, setLookId] = useState<string | null>(null);
  const look = lookId ? library.documents.find((item) => item.id === lookId) : undefined;
  const dragId = useRef<string | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const previous = useRef(folder);
  useEffect(() => {
    if (creating) input.current?.focus();
  }, [creating]);
  useEffect(() => {
    if (previous.current !== folder) {
      previous.current = folder;
      setCreating(false);
      setFilter('');
      setMessage('');
      setExpanded(null);
      setLookId(null);
      toolbar.current?.focus();
    }
  }, [folder]);
  function closeForm() {
    setCreating(false);
    setName('');
    createRef.current?.focus();
  }
  function file(doc: DraftDocument, target: string) {
    if ((doc.packageName ?? '') !== target && move(doc, target || undefined))
      setMessage(`「${doc.title}」已移至「${folderLabel(target)}」。`);
  }
  function dropTarget(target: string): React.HTMLAttributes<HTMLElement> {
    return {
      onDragOver(event) {
        if (!dragId.current || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setOver(target);
      },
      onDragLeave(event) {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(null);
      },
      onDrop(event) {
        event.preventDefault();
        setOver(null);
        const id = dragId.current;
        dragId.current = null;
        if (!id || event.dataTransfer.getData(DRAG_TYPE) !== id) return;
        const doc = library.documents.find((item) => item.id === id);
        if (doc) file(doc, target);
      },
    };
  }
  function fileTiles(files: DraftDocument[], search = false) {
    return files.map((doc) => (
      <li
        key={doc.id}
        className="finder-item"
        draggable
        onDragStart={(event) => {
          dragId.current = doc.id;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(DRAG_TYPE, doc.id);
        }}
        onDragEnd={() => {
          dragId.current = null;
          setOver(null);
        }}
      >
        <button
          type="button"
          className="finder-tile"
          aria-label={doc.title}
          title={`${doc.title} · 空格快速预览`}
          onClick={() => openDoc(doc)}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              if (!e.repeat) setLookId(doc.id);
            }
          }}
        >
          <span className="finder-art">
            <PaperIcon doc={doc} />
          </span>
          <span className="finder-name">{doc.title}</span>
          {search && <small>{folderLabel(doc.packageName ?? '')}</small>}
        </button>
        <div className="finder-file-actions">
          <button
            type="button"
            className="finder-aux"
            title="快速预览"
            aria-label={`快速预览「${doc.title}」`}
            onClick={() => setLookId(doc.id)}
          >
            <Eye size={15} />
          </button>
          {!!library.packages?.length && (
            <select
              className="draft-move"
              aria-label={`移动「${doc.title}」`}
              value=""
              onChange={(e) => file(doc, e.target.value.slice(1))}
            >
              <option value="" disabled>
                移动到…
              </option>
              {[...groups.keys()]
                .filter((pkg) => pkg !== (doc.packageName ?? ''))
                .map((pkg) => (
                  <option key={pkg} value={'p' + pkg}>
                    {folderLabel(pkg)}
                  </option>
                ))}
            </select>
          )}
        </div>
      </li>
    ));
  }
  function fileList(files: DraftDocument[], search = false) {
    return (
      <ul className="finder-grid finder-files" aria-label="文章">
        {fileTiles(files, search)}
      </ul>
    );
  }
  const query = filter.trim().toLowerCase();
  const hits = query ? articles.filter((doc) => doc.title.toLowerCase().includes(query)) : [];
  return (
    <section className="draft-explorer" aria-label="定稿目录">
      <header ref={toolbar} tabIndex={-1} className="finder-toolbar">
        {!shelf && (
          <div className="finder-path">
            <button type="button" aria-label="全部 Package" title="返回全部 Package" onClick={() => openFolder()}>
              <ArrowLeft size={17} />
            </button>
            <h2>{folderLabel(folder)}</h2>
          </div>
        )}
        <div className="draft-actions">
          {shelf && (
            <button
              ref={createRef}
              type="button"
              className="resume-button"
              disabled={(library.packages?.length ?? 0) >= MAX_PACKAGES}
              onClick={() => {
                setCreating(true);
                setMessage('');
              }}
            >
              <FolderPlus size={15} aria-hidden="true" />
              新建 Package
            </button>
          )}
          {newFile}
        </div>
        <label className="draft-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label="搜索定稿"
            type="search"
            placeholder={shelf ? '搜索所有定稿' : '搜索此文件夹'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      </header>
      {creating && shelf && (
        <form
          className="draft-create"
          onSubmit={(e) => {
            e.preventDefault();
            const value = name.trim();
            if (!validPackageName(value) || groups.has(value)) {
              setMessage(!validPackageName(value) ? '请输入有效的 Package 名称。' : '这个名称已被使用，请换一个。');
              input.current?.focus();
              return;
            }
            createFolder(value);
            closeForm();
            setMessage(`已创建「${value}」。`);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeForm();
          }}
        >
          <input
            ref={input}
            aria-label="Package 名称"
            maxLength={MAX_PACKAGE_NAME}
            placeholder="例如：面试准备"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="resume-button">
            创建 Package
          </button>
          <button type="button" className="resume-button" onClick={closeForm}>
            取消
          </button>
        </form>
      )}
      {createForm}
      {query ? (
        hits.length ? (
          fileList(hits, true)
        ) : (
          <p className="draft-empty" role="status">
            没有匹配的定稿。
          </p>
        )
      ) : shelf ? (
        <>
          <ul className="finder-grid" aria-label="根目录">
            {library.packages?.map((pkg) => {
              const label = folderLabel(pkg);
              const unfolded = expanded === pkg;
              return (
                <li key={pkg} className={`finder-item ${over === pkg ? 'is-drop' : ''}`} {...dropTarget(pkg)}>
                  <button
                    type="button"
                    className="finder-tile"
                    aria-label={`打开 Package：${label}`}
                    title={`${label} · ${groups.get(pkg)?.length ?? 0} 篇`}
                    onClick={() => openFolder(pkg)}
                  >
                    <span className="finder-art" aria-hidden="true">
                      <span className="finder-folder">
                        <i />
                      </span>
                    </span>
                    <span className="finder-name">{label}</span>
                  </button>
                  <button
                    className="finder-peek finder-aux"
                    aria-expanded={unfolded}
                    aria-label={`${unfolded ? '收起' : '展开'}${label}文件列表`}
                    title="展开文章，可拖到其他文件夹"
                    type="button"
                    onClick={() => setExpanded(unfolded ? null : pkg)}
                  >
                    <ChevronDown size={15} />
                  </button>
                </li>
              );
            })}
            {fileTiles(rootFiles)}
          </ul>
          {!library.packages?.length && !rootFiles.length && (
            <p className="draft-empty">根目录还没有内容。可以新建定稿或 Package。</p>
          )}
          {expanded !== null && groups.has(expanded) && (
            <section className="finder-tray" aria-label={`${folderLabel(expanded)}文件列表`}>
              <header>
                <span>{folderLabel(expanded)}</span>
                <button type="button" aria-label="收起文件列表" onClick={() => setExpanded(null)}>
                  <X size={14} />
                </button>
              </header>
              {groups.get(expanded)!.length ? (
                fileList(groups.get(expanded)!)
              ) : (
                <p className="draft-empty">暂无文章，可将文章拖到文件夹图标上。</p>
              )}
            </section>
          )}
        </>
      ) : articles.length ? (
        fileList(articles)
      ) : (
        <p className="draft-empty">这个文件夹还没有文章。可以在这里新建定稿，或从目录移入文章。</p>
      )}
      <p className="draft-explorer-status" role="status">
        {message}
      </p>
      {look && <QuickLook doc={look} close={() => setLookId(null)} open={() => openDoc(look)} />}
    </section>
  );
}
