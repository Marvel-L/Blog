import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, ChevronDown, ChevronRight, Copy, FileText, Folder, Plus, Trash2, X } from 'lucide-react';
import DraftExplorer from './DraftExplorer';
import { MAX_DOCUMENTS, inPackage, type DraftDocument, type DraftLibrary } from './model';
import { copyDocument, newDocument } from './library';

function ArticleSwitcher({
  library,
  doc,
  select,
  back,
}: {
  library: DraftLibrary;
  doc: DraftDocument;
  select: (id: string) => boolean;
  back: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState<string>();
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const activeFolder = folder && library.packages?.includes(folder) ? folder : undefined;
  const files = library.documents.filter((item) => item.packageName === activeFolder);

  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open, activeFolder]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <nav className="draft-switcher" aria-label="文章导航">
      <button type="button" onClick={back}>
        <ArrowLeft size={14} aria-hidden="true" />
        返回目录
      </button>
      <div
        className="draft-picker"
        ref={picker}
        onKeyDown={(event) => {
          if (open && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
      >
        <button
          ref={trigger}
          className="resume-button draft-picker-trigger"
          type="button"
          aria-label="切换文章"
          aria-expanded={open}
          aria-controls={open ? 'draft-file-picker' : undefined}
          onClick={() => {
            if (open) close();
            else {
              setFolder(undefined);
              setOpen(true);
            }
          }}
        >
          <FileText size={15} aria-hidden="true" />
          <span>{doc.title}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {open && (
          <div
            className="draft-picker-panel"
            id="draft-file-picker"
            role="region"
            aria-label="选择文章"
            tabIndex={-1}
            ref={panel}
          >
            <div className="draft-picker-path">
              {activeFolder ? (
                <>
                  <button type="button" aria-label="返回根目录" onClick={() => setFolder(undefined)}>
                    <ArrowLeft size={14} aria-hidden="true" />
                  </button>
                  <span>{activeFolder}</span>
                </>
              ) : (
                <span>根目录</span>
              )}
            </div>
            <ul
              className="draft-picker-list"
              aria-label={activeFolder ? `${activeFolder}中的文件` : '根目录文件与 Package'}
            >
              {!activeFolder &&
                library.packages?.map((name) => (
                  <li key={`package:${name}`}>
                    <button type="button" aria-label={`打开 Package：${name}`} onClick={() => setFolder(name)}>
                      <Folder size={16} aria-hidden="true" />
                      <span>{name}</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              {files.map((item) => (
                <li key={`file:${item.id}`}>
                  <button
                    type="button"
                    aria-current={item.id === doc.id ? 'true' : undefined}
                    onClick={() => {
                      if (item.id === doc.id || select(item.id)) close();
                    }}
                  >
                    <FileText size={16} aria-hidden="true" />
                    <span>{item.title}</span>
                    {item.id === doc.id && <Check size={15} aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
            {!files.length && (activeFolder || !library.packages?.length) && (
              <p className="draft-picker-empty">这里还没有文章。</p>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}

export default function Drafts({
  library,
  onChange,
  children,
}: {
  library: DraftLibrary;
  onChange: (library: DraftLibrary) => void;
  children: (
    doc: DraftDocument,
    update: (doc: DraftDocument) => void,
    onCommentDraft: (pending: boolean) => void,
  ) => React.ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const doc = library.documents.find((item) => item.id === params.get('document'));
  const requested = params.get('package');
  // Empty or stale package links fall back to the mixed root view.
  const folder = doc ? doc.packageName : requested && library.packages?.includes(requested) ? requested : undefined;
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState(false);
  const [pendingComment, setPendingComment] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (creating) titleRef.current?.focus();
  }, [creating]);
  const navigate = (id: string | undefined, where: string | undefined, force = false) => {
    if (!force && id !== doc?.id && pendingComment && !window.confirm('当前评论尚未提交。放弃评论输入并切换定稿？'))
      return false;
    const next = new URLSearchParams(params);
    if (id) next.set('document', id);
    else next.delete('document');
    if (where !== undefined && !id) next.set('package', where);
    else next.delete('package');
    setParams(next, { replace: force });
    setCreating(false);
    setTitle('');
    setTemplate(false);
    if (id !== doc?.id) setPendingComment(false);
    return true;
  };
  const update = (next: DraftDocument) =>
    onChange({
      ...library,
      documents: library.documents.map((item) =>
        item.id === next.id ? { ...next, updatedAt: new Date().toISOString() } : item,
      ),
    });
  const add = (next: DraftDocument) => {
    if (!navigate(next.id, undefined)) return;
    onChange({ ...library, documents: [...library.documents, inPackage(next, folder)] });
  };
  const newFile = (
    <button
      ref={createRef}
      className="resume-button"
      type="button"
      disabled={library.documents.length >= MAX_DOCUMENTS}
      onClick={() => setCreating(true)}
    >
      <Plus size={15} aria-hidden="true" />
      新建定稿
    </button>
  );
  const close = () => {
    setCreating(false);
    createRef.current?.focus();
  };
  const createForm = creating && (
    <form
      className="draft-create"
      onSubmit={(event) => {
        event.preventDefault();
        if (library.documents.length < MAX_DOCUMENTS) add(newDocument(title, template));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      <input
        ref={titleRef}
        aria-label="新定稿名称"
        placeholder="例如：项目面试主稿"
        maxLength={120}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <label>
        <input type="checkbox" checked={template} onChange={(event) => setTemplate(event.target.checked)} />
        填入面试提纲
      </label>
      <button type="submit" className="resume-button">
        创建
      </button>
      <button type="button" className="resume-button" aria-label="取消新建定稿" onClick={close}>
        <X size={15} />
      </button>
    </form>
  );
  if (!doc)
    return (
      <DraftExplorer
        library={library}
        folder={folder}
        newFile={newFile}
        createForm={createForm}
        openFolder={(name) => navigate(undefined, name)}
        openDoc={(item) => navigate(item.id, undefined)}
        createFolder={(name) => onChange({ ...library, packages: [...(library.packages ?? []), name] })}
        move={(item, destination) => {
          if (destination && !library.packages?.includes(destination)) return false;
          onChange({
            ...library,
            documents: library.documents.map((d) => (d.id === item.id ? inPackage(d, destination) : d)),
          });
          return true;
        }}
      />
    );
  return (
    <>
      <ArticleSwitcher
        library={library}
        doc={doc}
        select={(id) => navigate(id, undefined)}
        back={() => navigate(undefined, folder)}
      />
      <div className="draft-document-meta">
        <input
          aria-label="定稿名称"
          value={doc.title}
          maxLength={120}
          onChange={(event) => {
            if (event.target.value.trim()) update({ ...doc, title: event.target.value });
          }}
        />
        {newFile}
        <button
          className="resume-button"
          type="button"
          disabled={library.documents.length >= MAX_DOCUMENTS}
          onClick={() => add(copyDocument(doc))}
        >
          <Copy size={14} aria-hidden="true" />
          复制
        </button>
        <button
          className="resume-button"
          type="button"
          onClick={() => {
            if (!window.confirm(`删除「${doc.title}」及其评论？请先备份需要保留的内容。`)) return;
            const next = library.documents.filter((item) => item.id !== doc.id);
            onChange({ ...library, documents: next });
            navigate(next.find((item) => item.packageName === folder)?.id, folder, true);
          }}
        >
          <Trash2 size={14} aria-hidden="true" />
          删除
        </button>
      </div>
      {createForm}
      {children(doc, update, setPendingComment)}
    </>
  );
}
