import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronRight, FileText, FolderPlus, GripVertical, Search } from 'lucide-react';
import { MAX_PACKAGES, MAX_PACKAGE_NAME, validPackageName, type DraftDocument, type DraftLibrary } from './model';

const DRAG_TYPE = 'application/x-dblog-draft';
const folderLabel = (name: string) => name || '未归类';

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
  const articles = shelf ? library.documents : (groups.get(folder) ?? []);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [over, setOver] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const dragId = useRef<string | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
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
      heading.current?.focus();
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
  function fileList(files: DraftDocument[], search = false) {
    return (
      <ul className="draft-files">
        {files.map((doc) => (
          <li
            key={doc.id}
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
            <GripVertical size={14} aria-hidden="true" className="draft-grip" />
            <button type="button" className="draft-file" aria-label={doc.title} onClick={() => openDoc(doc)}>
              <FileText size={16} aria-hidden="true" />
              <span>
                {doc.title}
                {search && <small>{folderLabel(doc.packageName ?? '')}</small>}
              </span>
            </button>
            {!!library.packages?.length && (
              <select
                className="draft-move"
                aria-label={`移动「${doc.title}」`}
                value=""
                onChange={(event) => file(doc, event.target.value.slice(1))}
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
          </li>
        ))}
      </ul>
    );
  }
  const query = filter.trim().toLowerCase();
  const hits = query ? articles.filter((doc) => doc.title.toLowerCase().includes(query)) : [];
  return (
    <section className="draft-explorer" aria-label="定稿目录">
      <header className="draft-explorer-heading">
        <div>
          {!shelf && (
            <button type="button" className="draft-back" onClick={() => openFolder()}>
              <ArrowLeft size={14} aria-hidden="true" />
              全部 Package
            </button>
          )}
          <div className="draft-kicker" aria-hidden="true">
            {shelf ? 'WORKSPACE  /  COLLECTIONS' : 'PACKAGE  /  FILES'}
          </div>
          <h2 ref={heading} tabIndex={-1}>
            {shelf ? 'Package 目录' : folderLabel(folder)}
          </h2>
          <p>
            {shelf
              ? `${library.packages?.length ?? 0} 个自建文件夹 · ${articles.length} 篇定稿`
              : `${articles.length} 篇定稿`}
          </p>
        </div>
        <div className="draft-actions">
          {shelf && (
            <button
              ref={createRef}
              type="button"
              className="resume-button draft-primary"
              disabled={(library.packages?.length ?? 0) >= MAX_PACKAGES}
              onClick={() => {
                setCreating(true);
                setMessage('');
              }}
            >
              <FolderPlus size={16} aria-hidden="true" />
              新建 Package
            </button>
          )}
          {newFile}
        </div>
      </header>
      {creating && shelf && (
        <form
          className="draft-create"
          onSubmit={(event) => {
            event.preventDefault();
            const value = name.trim();
            if (!validPackageName(value) || groups.has(value) || value === '未归类') {
              setMessage(!validPackageName(value) ? '请输入有效的 Package 名称。' : '这个名称已被使用，请换一个。');
              input.current?.focus();
              return;
            }
            createFolder(value);
            closeForm();
            setMessage(`已创建「${value}」。`);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeForm();
          }}
        >
          <input
            ref={input}
            aria-label="Package 名称"
            maxLength={MAX_PACKAGE_NAME}
            placeholder="例如：面试准备"
            value={name}
            onChange={(event) => setName(event.target.value)}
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
      <div className="draft-explorer-tools">
        <p>{shelf ? '打开文件夹浏览文章，或展开文件列表，拖动文章归类。' : '点击文章名称，进入阅读与编辑。'}</p>
        <label className="draft-search">
          <Search size={14} aria-hidden="true" />
          <input
            aria-label="搜索定稿"
            type="search"
            placeholder={shelf ? '搜索所有定稿' : '搜索此文件夹'}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </label>
      </div>
      {query ? (
        <>
          {hits.length ? (
            fileList(hits, true)
          ) : (
            <p className="draft-empty" role="status">
              没有匹配的定稿。
            </p>
          )}
        </>
      ) : shelf ? (
        <ul className="draft-folders">
          {[...(library.packages ?? []), ''].map((pkg, i) => {
            const files = groups.get(pkg) ?? [];
            const label = folderLabel(pkg);
            const unfolded = expanded === pkg;
            return (
              <li key={pkg} className={over === pkg ? 'is-drop' : ''} {...dropTarget(pkg)}>
                <div className="draft-folder-row">
                  <button
                    type="button"
                    className="draft-folder"
                    aria-label={`打开 Package：${label}`}
                    onClick={() => openFolder(pkg)}
                  >
                    <span className={`draft-folder-icon tone-${pkg ? i % 4 : 'neutral'}`} aria-hidden="true">
                      <i />
                    </span>
                    <span className="draft-folder-copy">
                      <strong>{label}</strong>
                      <small>{pkg ? `PACKAGE ${String(i + 1).padStart(2, '0')}` : 'INBOX'}</small>
                    </span>
                    <span className="draft-file-count">{files.length} 篇</span>
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                  <button
                    className="draft-expand"
                    type="button"
                    aria-label={`${unfolded ? '收起' : '展开'}${label}文件列表`}
                    aria-expanded={unfolded}
                    title="展开文件列表以拖动文章"
                    onClick={() => setExpanded(unfolded ? null : pkg)}
                  >
                    <ChevronRight size={17} aria-hidden="true" />
                  </button>
                </div>
                {unfolded && (
                  <div className="draft-inline-files">
                    {files.length ? fileList(files) : <p className="draft-empty">暂无文章，可将文章拖到这里。</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : articles.length ? (
        fileList(articles)
      ) : (
        <p className="draft-empty">这个文件夹还没有文章。可以在这里新建定稿，或从目录移入文章。</p>
      )}
      <p className="draft-explorer-status" role="status">
        {message}
      </p>
    </section>
  );
}
