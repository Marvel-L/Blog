import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, FileText, Folder, FolderOpen, FolderPlus } from 'lucide-react';
import { MAX_PACKAGES, MAX_PACKAGE_NAME, validPackageName, type DraftDocument, type DraftLibrary } from './model';

const DRAG_TYPE = 'application/x-dblog-draft';

export default function DraftExplorer({
  library,
  folder,
  selected,
  openFolder,
  openDoc,
  createFolder,
  move,
}: {
  library: DraftLibrary;
  folder?: string;
  selected?: string;
  openFolder: (name?: string) => void;
  openDoc: (doc: DraftDocument) => void;
  createFolder: (name: string) => void;
  move: (doc: DraftDocument, name?: string) => boolean;
}) {
  const packages = library.packages ?? [];
  const articles = library.documents.filter((doc) => doc.packageName === folder);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [over, setOver] = useState<string | null>(null);
  const dragId = useRef<string | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const location = useRef<HTMLHeadingElement>(null);
  const previousFolder = useRef(folder);
  useEffect(() => {
    if (creating) input.current?.focus();
  }, [creating]);
  useEffect(() => {
    if (previousFolder.current !== folder) {
      previousFolder.current = folder;
      setCreating(false);
      setMessage('');
      location.current?.focus();
    }
  }, [folder]);
  function closeForm() {
    setCreating(false);
    setName('');
    createRef.current?.focus();
  }
  function file(doc: DraftDocument, target?: string) {
    if (move(doc, target)) setMessage(`「${doc.title}」已移至${target ? `「${target}」` : '根目录'}。`);
  }
  function dropTarget(target?: string): React.HTMLAttributes<HTMLElement> {
    const key = target ?? '';
    return {
      onDragOver(event) {
        if (!dragId.current || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setOver(key);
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
  return (
    <section className="draft-explorer" aria-label="定稿目录">
      <header className="draft-explorer-heading">
        <h2 ref={location} tabIndex={-1}>
          <FolderOpen size={18} aria-hidden="true" />
          {folder ?? '根目录'}
        </h2>
        {folder ? (
          <button
            className={`resume-button ${over === '' ? 'is-drop' : ''}`}
            type="button"
            onClick={() => openFolder()}
            {...dropTarget()}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            返回根目录
          </button>
        ) : (
          <button
            ref={createRef}
            type="button"
            className="resume-button"
            disabled={packages.length >= MAX_PACKAGES}
            onClick={() => {
              setCreating(true);
              setMessage('');
            }}
          >
            <FolderPlus size={15} aria-hidden="true" />
            新建 Package
          </button>
        )}
      </header>
      {creating && !folder && (
        <form
          className="draft-create"
          onSubmit={(event) => {
            event.preventDefault();
            const value = name.trim();
            if (!validPackageName(value)) {
              setMessage('请输入有效的 Package 名称。');
              input.current?.focus();
              return;
            }
            if (packages.includes(value)) {
              setMessage('已有同名 Package，请换一个名称。');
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
          <button className="resume-button" type="submit">
            创建 Package
          </button>
          <button className="resume-button" type="button" onClick={closeForm}>
            取消
          </button>
        </form>
      )}
      {!folder && packages.length > 0 && (
        <>
          <p className="draft-explorer-hint">将文章拖到文件夹中归类，双击文件夹打开。</p>
          <ul className="draft-folders">
            {packages.map((pkg) => (
              <li key={pkg} className={over === pkg ? 'is-drop' : ''} {...dropTarget(pkg)}>
                <button
                  type="button"
                  className="draft-folder"
                  aria-label={`打开 Package：${pkg}`}
                  onDoubleClick={() => openFolder(pkg)}
                  onClick={(event) => {
                    // Keyboard / assistive activation has detail 0; touch needs only one tap.
                    if (
                      event.detail === 0 ||
                      ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch')
                    )
                      openFolder(pkg);
                  }}
                >
                  <Folder size={26} aria-hidden="true" />
                  <span>
                    <strong>{pkg}</strong>
                    <small>{library.documents.filter((doc) => doc.packageName === pkg).length} 篇</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="draft-enter"
                  aria-label={`进入 ${pkg}`}
                  onClick={() => openFolder(pkg)}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="draft-section-label">
        {folder ? '文件夹内的文章' : '未归类文章'} · {articles.length}
      </p>
      {articles.length ? (
        <ul className="draft-files">
          {articles.map((doc) => (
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
              <button
                type="button"
                className="draft-file"
                aria-current={selected === doc.id ? 'true' : undefined}
                onClick={() => openDoc(doc)}
              >
                <FileText size={16} aria-hidden="true" />
                <span>{doc.title}</span>
              </button>
              {!!packages.length && (
                <select
                  className="draft-move"
                  aria-label={`移动「${doc.title}」`}
                  value=""
                  onChange={(event) =>
                    file(doc, event.target.value === '/root' ? undefined : event.target.value.slice(2))
                  }
                >
                  <option value="" disabled>
                    移动到…
                  </option>
                  {folder && <option value="/root">根目录</option>}
                  {packages
                    .filter((pkg) => pkg !== folder)
                    .map((pkg) => (
                      <option key={pkg} value={`p:${pkg}`}>
                        {pkg}
                      </option>
                    ))}
                </select>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="draft-explorer-hint">
          {folder ? '这个 Package 还没有文章。可在这里新建定稿，或从根目录拖入文章。' : '根目录暂无未归类文章。'}
        </p>
      )}
      <p className="draft-explorer-status" role="status">
        {message}
      </p>
    </section>
  );
}
