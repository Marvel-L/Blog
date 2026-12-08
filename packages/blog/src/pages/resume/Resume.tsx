import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useHref, useSearchParams } from 'react-router-dom';
import { Cloud, Download, FileText, History, LockKeyhole, RefreshCw, Upload, X } from 'lucide-react';
import { AccountCredentials } from '@/cloud/AccountCredentials';
import { Seo } from '@/components/Seo';
import { downloadBlob } from '@/utils/download';
import { useResume } from './useResume';
import { importNotice } from './markdown';
import { validLibrary, validResumeState, type DraftDocument, type DraftLibrary, type ResumeState } from './model';
import { applyImport, planImport, type ImportItem } from './imports';
import Drafts from './DraftLibrary';
import { downloadTitle } from './library';
import { printDocument } from './print';
import './resume.css';

const ResumeEditor = lazy(() => import('./ResumeEditor'));
type Mode = 'edit' | 'markdown' | 'preview';
const statusText = {
  saved: '已保存到云端',
  pending: '待保存',
  saving: '正在保存…',
  error: '保存失败',
  conflict: '存在版本冲突',
};

export default function Resume() {
  const resume = useResume();
  const [params] = useSearchParams();
  const library = resume.view?.state;
  const directoryOnly = !library?.documents.some((doc) => doc.id === params.get('document'));
  const [backupError, setBackupError] = useState('');
  const returnTo = useHref('/resume');
  const backupLibrary = () => {
    try {
      downloadBlob(
        new Blob([JSON.stringify(resume.view!.state, null, 2)], { type: 'application/json' }),
        '我的定稿-全部备份.json',
      );
    } catch {
      setBackupError('备份下载失败，请重试。');
    }
  };
  return (
    <section
      className="resume-page"
      aria-label="我的定稿"
      data-directory={resume.phase === 'ready' && directoryOnly ? 'true' : undefined}
    >
      {(resume.phase === 'loading' || resume.phase === 'error') && <h1 className="sr-only">定稿工作区</h1>}
      <Seo
        title="我的定稿"
        description="管理自己的简历、面试主稿与定稿，支持 Markdown、文档编辑、预览和评论。"
        url="/resume"
        noindex
      />
      {resume.phase === 'loading' && (
        <p className="resume-access" role="status">
          正在加载定稿…
        </p>
      )}
      {resume.phase === 'unauthorized' && (
        <div className="resume-access">
          <FileText size={30} className="resume-access-icon" aria-hidden="true" />
          <h1>我的定稿</h1>
          <p>登录后管理简历和面试主稿，内容仅自己可见。</p>
          <AccountCredentials user={null} onUser={() => void resume.reload()} />
          <a
            className="resume-button resume-github"
            href={`/api/v1/auth/github/start?return_to=${encodeURIComponent(returnTo)}`}
          >
            使用 GitHub 登录
          </a>
        </div>
      )}
      {resume.phase === 'error' && (
        <div className="resume-access">
          <p role="alert">{resume.error}</p>
          <button type="button" className="resume-button" onClick={() => void resume.reload()}>
            重新加载
          </button>
        </div>
      )}
      {resume.phase === 'ready' && resume.user && resume.view && (
        <div key={`${resume.user.id}:${resume.sessionId}`}>
          <header className="resume-heading">
            <div className="resume-title">
              <FileText size={19} aria-hidden="true" />
              <h1>我的定稿</h1>
              <span>
                <LockKeyhole size={12} aria-hidden="true" />
                仅自己可见
              </span>
            </div>
          </header>
          {!directoryOnly && <ImportHistory resume={resume} />}
          <Drafts library={resume.view.state} onChange={resume.update}>
            {(doc, update, onCommentDraft) => (
              <Workspace
                key={doc.id}
                resume={resume}
                doc={doc}
                update={(content) => update({ ...doc, content })}
                onCommentDraft={onCommentDraft}
              />
            )}
          </Drafts>
          {directoryOnly && <ImportHistory resume={resume} />}
          {backupError && <p role="alert">{backupError}</p>}
          {directoryOnly && (
            <div className="resume-empty-sync">
              <p role="status">{statusText[resume.view.status]}</p>
              {(resume.error || resume.view.error || resume.view.recoveryError) && (
                <div className="resume-error" role="alert">
                  <p>{resume.error || resume.view.error || resume.view.recoveryError}</p>
                  <button type="button" className="resume-button" onClick={backupLibrary}>
                    下载本机草稿
                  </button>
                  {resume.view.status === 'conflict' ? (
                    <button
                      type="button"
                      className="resume-button"
                      onClick={() => {
                        if (window.confirm('读取云端版本将替换当前草稿，请先备份需要保留的内容。继续？'))
                          void resume.reload(true);
                      }}
                    >
                      读取云端版本
                    </button>
                  ) : (
                    <button type="button" className="resume-button" onClick={() => void resume.sync()}>
                      重试保存
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <ResumeSync resume={resume} exportBackup={backupLibrary} />
        </div>
      )}
    </section>
  );
}

function Workspace({
  resume,
  doc,
  update,
  onCommentDraft,
}: {
  resume: ReturnType<typeof useResume>;
  doc: DraftDocument;
  update: (content: ResumeState) => void;
  onCommentDraft: (pending: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>('edit');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<{
    base: DraftLibrary;
    items: ImportItem[];
    packages?: string[];
    label: string;
    notice: string;
  } | null>(null);
  const [choices, setChoices] = useState<Record<string, 'keep' | 'replace'>>({});
  const file = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const view = resume.view!;
  const contentRef = useRef(doc.content);
  contentRef.current = doc.content;
  const libraryRef = useRef(view.state);
  libraryRef.current = view.state;
  const printJob = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      ++generation.current;
      printJob.current?.();
    },
    [],
  );
  const exportMarkdown = () => {
    try {
      downloadBlob(
        new Blob([contentRef.current.markdown], { type: 'text/markdown;charset=utf-8' }),
        `${downloadTitle(doc.title)}.md`,
      );
      if (contentRef.current.comments?.length)
        setNotice('Markdown 已导出。文章 ID、版本时间和评论请使用「备份当前文章」导出。');
    } catch {
      setError('Markdown 下载失败，请切换源码模式复制内容。');
    }
  };
  const exportBackup = () => {
    try {
      downloadBlob(
        new Blob(
          [
            JSON.stringify(
              { version: 2, documents: [doc], ...(doc.packageName ? { packages: [doc.packageName] } : {}) },
              null,
              2,
            ),
          ],
          { type: 'application/json' },
        ),
        `${downloadTitle(doc.title)}-备份.json`,
      );
    } catch {
      setError('备份下载失败，请重试。');
    }
  };
  const importFile = async (input: File) => {
    const id = ++generation.current;
    setError('');
    setNotice('');
    setPreview(null);
    setChoices({});
    setImporting(true);
    const before = libraryRef.current;
    try {
      const backup = /\.json$/i.test(input.name);
      if (!/\.(md|markdown|txt|json)$/i.test(input.name) || input.size > (backup ? 8 : 1) * 1024 * 1024)
        throw new Error('请选择 1 MB 以内的 Markdown 文件，或 8 MB 以内的定稿 JSON 备份。');
      const text = (await input.text()).replace(/^\uFEFF/, '');
      if (id !== generation.current) return;
      if (libraryRef.current !== before) throw new Error('读取文件期间定稿已更改，请重新导入。');
      const imported = backup ? JSON.parse(text) : { version: 1, markdown: text, comments: [] };
      if (backup && validLibrary(imported)) {
        setPreview({
          base: before,
          items: planImport(before, imported),
          packages: imported.packages,
          label: input.name,
          notice: '',
        });
        return;
      }
      if (!validResumeState(imported)) throw new Error('文件格式或内容长度不符合定稿要求。');
      const incoming = { ...doc, content: imported, updatedAt: new Date().toISOString() };
      setChoices({ [doc.id]: 'replace' });
      setPreview({
        base: before,
        items: planImport(before, { version: 2, documents: [incoming] }),
        label: input.name,
        notice: backup ? '正文与评论已从备份恢复。' : importNotice(text),
      });
    } catch (cause) {
      if (id === generation.current) setError(cause instanceof Error ? cause.message : '文件读取失败，请重试');
    } finally {
      if (id === generation.current) setImporting(false);
    }
  };
  const confirmImport = () => {
    if (!preview) return;
    try {
      if (libraryRef.current !== preview.base) throw new Error('预览期间定稿已更改，请重新导入以核对最新版本。');
      const next = applyImport(preview.base, preview.items, choices, preview.packages);
      resume.importLibrary(next, preview.label);
      const added = preview.items.filter((item) => item.status === 'new').length;
      const updated = preview.items.filter(
        (item) => item.status === 'update' || (item.status === 'conflict' && choices[item.incoming.id] === 'replace'),
      ).length;
      setNotice(
        `导入完成：新增 ${added} 篇，更新 ${updated} 篇，跳过 ${preview.items.length - added - updated} 篇。${preview.notice}`,
      );
      setPreview(null);
      setMode('edit');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '导入失败，请重试。');
    }
  };
  useEffect(() => {
    const save = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void resume.sync();
      }
    };
    window.addEventListener('keydown', save);
    return () => window.removeEventListener('keydown', save);
  }, [resume]);

  return (
    <>
      <header className="resume-heading">
        <div className="resume-file-actions">
          <button type="button" className="resume-button" disabled={importing} onClick={() => file.current?.click()}>
            <Upload size={14} aria-hidden="true" />
            {importing ? '读取中…' : '导入'}
          </button>
          <button type="button" className="resume-button" onClick={exportMarkdown}>
            <Download size={14} aria-hidden="true" />
            导出 Markdown
          </button>
          <button
            type="button"
            className="resume-button"
            onClick={() => {
              try {
                printJob.current?.();
                printJob.current = printDocument(doc, setError);
                setNotice('打印预览中选择「另存为 PDF」。PDF 从当前正文生成，不包含评论。');
              } catch {
                setError('打印预览打开失败，请重试。');
              }
            }}
          >
            打印 / PDF
          </button>
          <button
            type="button"
            className="resume-button"
            title="只备份当前文章，包含文章 ID、版本时间、正文与评论"
            onClick={exportBackup}
          >
            备份当前文章
          </button>
          <button
            type="button"
            className="resume-button"
            onClick={async () => {
              const id = generation.current;
              try {
                const link = new URL(window.location.href);
                link.search = '';
                link.hash = '';
                link.searchParams.set('document', doc.id);
                await navigator.clipboard.writeText(link.href);
                if (id === generation.current) setNotice('定稿链接已复制，登录同一账号后可打开。');
              } catch {
                if (id === generation.current) setError('链接复制失败，可以复制浏览器地址。');
              }
            }}
          >
            复制链接
          </button>
          <input
            ref={file}
            className="sr-only"
            type="file"
            aria-label="导入定稿 Markdown 或备份文件"
            accept=".md,.markdown,.txt,.json,text/markdown,text/plain,application/json"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) void importFile(selected);
            }}
          />
        </div>
      </header>
      {preview && (
        <div className="resume-import-preview" role="region" aria-label="导入预览">
          <strong>导入预览 · {preview.items.length} 篇</strong>
          <p>按文章 ID 更新；相同内容跳过。确认后保存导入前版本，可在「导入历史」回滚。</p>
          <div className="resume-import-table">
            <table>
              <thead>
                <tr>
                  <th>文章</th>
                  <th>当前更新时间</th>
                  <th>文件更新时间</th>
                  <th>处理方式</th>
                </tr>
              </thead>
              <tbody>
                {preview.items.map((item) => (
                  <tr key={item.incoming.id}>
                    <td>
                      {item.incoming.title}
                      <small>{item.incoming.id}</small>
                    </td>
                    <td>
                      {item.current?.updatedAt
                        ? new Date(item.current.updatedAt).toLocaleString('zh-CN')
                        : '无时间信息'}
                    </td>
                    <td>
                      {item.incoming.updatedAt
                        ? new Date(item.incoming.updatedAt).toLocaleString('zh-CN')
                        : '无时间信息'}
                    </td>
                    <td>
                      {item.status === 'conflict' ? (
                        <select
                          aria-label={`处理「${item.incoming.title}」版本差异`}
                          value={choices[item.incoming.id] ?? ''}
                          onChange={(event) =>
                            setChoices({ ...choices, [item.incoming.id]: event.target.value as 'keep' | 'replace' })
                          }
                        >
                          <option value="" disabled>
                            请选择版本
                          </option>
                          <option value="keep">保留当前版本</option>
                          <option value="replace">使用导入版本</option>
                        </select>
                      ) : (
                        { new: '新增文章', update: '更新同一文章', same: '内容相同，跳过' }[item.status]
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="resume-sync-actions">
            <button
              type="button"
              className="resume-button"
              disabled={preview.items.some((item) => item.status === 'conflict' && !choices[item.incoming.id])}
              onClick={confirmImport}
            >
              确认导入
            </button>
            <button type="button" className="resume-button" onClick={() => setPreview(null)}>
              取消导入
            </button>
          </div>
        </div>
      )}
      <div className="resume-mode-row">
        <div className="resume-modes" role="group" aria-label="定稿编辑模式">
          {(
            [
              ['edit', '文档编辑'],
              ['markdown', 'Markdown'],
              ['preview', '预览'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => {
                setMode(value);
                setError('');
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <span
          className={`resume-save-label ${view.status === 'error' || view.status === 'conflict' ? 'is-error' : ''}`}
          role="status"
        >
          {statusText[view.status]}
        </span>
      </div>
      {notice && (
        <p className="resume-notice" role="status">
          {notice}
          <button type="button" aria-label="关闭导入提示" onClick={() => setNotice('')}>
            <X size={14} />
          </button>
        </p>
      )}
      {(error || resume.error || view.error || view.recoveryError) && (
        <div className="resume-error" role="alert">
          <p>{error || resume.error || view.error || view.recoveryError}</p>
          <button type="button" className="resume-button" onClick={exportBackup}>
            下载本机草稿
          </button>
          {view.status !== 'conflict' && (
            <button type="button" className="resume-button" onClick={() => void resume.sync()}>
              重试保存
            </button>
          )}
          {view.status === 'conflict' && (
            <button
              type="button"
              className="resume-button"
              onClick={() => {
                if (window.confirm('使用云端的冲突版本，并保留本机其他文章的修改。确定继续？'))
                  void resume.acceptCloud();
              }}
            >
              使用云端冲突版本
            </button>
          )}
          {view.status === 'conflict' && (
            <button
              type="button"
              className="resume-button"
              onClick={() => {
                if (window.confirm('保留本机修改的文章，并合并云端其他文章。确定继续？')) void resume.keepLocal();
              }}
            >
              保留本机修改
            </button>
          )}
          {view.status === 'conflict' && (
            <button
              type="button"
              className="resume-button"
              onClick={() => {
                if (window.confirm('读取云端版本将替换当前草稿。请先下载需要保留的内容，确定继续？'))
                  void resume.reload(true);
              }}
            >
              读取全部云端版本
            </button>
          )}
        </div>
      )}
      <Suspense
        fallback={
          <p className="resume-access" role="status">
            正在打开文档…
          </p>
        }
      >
        <ResumeEditor
          state={doc.content}
          onChange={update}
          mode={mode}
          onModeChange={setMode}
          onError={setError}
          onCommentDraft={onCommentDraft}
        />
      </Suspense>
      <p className="resume-edit-hint">
        {mode === 'preview'
          ? '预览当前定稿，切换「文档编辑」继续修改。'
          : mode === 'markdown'
            ? '颜色、高亮和评论定位使用内嵌 HTML 保存；删除定位标记后，评论仍会保留。'
            : '选中文字后右键可添加评论、高亮、标红、标绿；手机上可使用上方工具栏。'}
      </p>
    </>
  );
}

function ImportHistory({ resume }: { resume: ReturnType<typeof useResume> }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  return (
    <div className="resume-import-history">
      <button type="button" className="resume-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <History size={14} aria-hidden="true" />
        导入历史{resume.history.length ? ` (${resume.history.length})` : ''}
      </button>
      {message && (
        <p className="resume-notice" role="status">
          {message}
        </p>
      )}
      {(error || resume.historyError) && <p role="alert">{error || resume.historyError}</p>}
      {open && (
        <div className="resume-history-list" role="region" aria-label="导入历史记录">
          <p>保存在当前浏览器，按账号隔离，最多保留 20 次导入与回滚记录。回滚会撤销所选记录及之后的导入。</p>
          {!resume.history.length && <p>暂无导入记录。</p>}
          {resume.history.map((record) => (
            <div key={record.id} className="resume-history-entry">
              <div>
                <strong>{record.label}</strong>
                <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString('zh-CN')}</time>
                <span>
                  {[
                    ...record.changes.map((change) => change.before?.title ?? change.after?.title),
                    ...(record.packageChanges?.added ?? []),
                    ...(record.packageChanges?.removed ?? []),
                  ].join('、')}
                </span>
              </div>
              <button
                type="button"
                className="resume-button"
                onClick={() => {
                  if (
                    !window.confirm(
                      `回滚到「${record.label}」之前？所选记录及之后导入涉及的文章会恢复到导入前，后续对这些文章的编辑也会被覆盖。`,
                    )
                  )
                    return;
                  try {
                    resume.rollback(record.id);
                    setError('');
                    setMessage('已恢复到导入前；恢复后的内容将自动同步到云端。');
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : '回滚失败，请重试。');
                  }
                }}
              >
                回滚到此前
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ResumeSync({ resume, exportBackup }: { resume: ReturnType<typeof useResume>; exportBackup: () => void }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const orb = useRef<HTMLButtonElement>(null);
  const view = resume.view!;
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !orb.current?.contains(event.target)
      )
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        orb.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return createPortal(
    <div className="resume-page resume-sync">
      {open && (
        <div ref={panel} className="resume-sync-panel" role="region" aria-label="定稿同步详情" tabIndex={-1}>
          <header>
            <strong>云端同步</strong>
            <button
              type="button"
              aria-label="关闭同步详情"
              onClick={() => {
                setOpen(false);
                orb.current?.focus();
              }}
            >
              <X size={16} />
            </button>
          </header>
          <p>
            {resume.user?.name || resume.user?.login} · {statusText[view.status]}
          </p>
          <p className="resume-sync-note">修改后自动保存到你的账号。</p>
          {view.updatedAt && (
            <p className="resume-sync-note">最近保存：{new Date(view.updatedAt).toLocaleString('zh-CN')}</p>
          )}
          <div className="resume-sync-actions">
            <button
              type="button"
              className="resume-button"
              disabled={view.status === 'saving' || view.status === 'conflict'}
              onClick={() => void resume.sync()}
            >
              立即保存
            </button>
            <button
              type="button"
              className="resume-button"
              disabled={view.status !== 'saved'}
              onClick={() => void resume.reload()}
            >
              刷新云端
            </button>
            <button type="button" className="resume-button" onClick={exportBackup}>
              备份全部文章
            </button>
          </div>
        </div>
      )}
      <button
        ref={orb}
        type="button"
        className={`resume-sync-orb is-${view.status}`}
        aria-label={`定稿云端同步：${statusText[view.status]}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {view.status === 'saving' ? <RefreshCw size={21} aria-hidden="true" /> : <Cloud size={23} aria-hidden="true" />}
        <i />
      </button>
    </div>,
    document.body,
  );
}
