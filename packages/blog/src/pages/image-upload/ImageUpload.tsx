import { useRef, useState } from 'react';
import { Link, useHref } from 'react-router-dom';
import { Check, Copy, ImagePlus, LoaderCircle, RefreshCw, Upload } from 'lucide-react';
import { AccountCredentials } from '@/cloud/AccountCredentials';
import { Seo } from '@/components/Seo';
import { copyTextToClipboard } from '@/utils/clipboard';
import { formatByteSize } from '@/pages/image-compress/compressImage';
import { imageLink, useImageLibrary, type UploadedImage } from './useImageLibrary';

export default function ImageUpload() {
  const library = useImageLibrary();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const returnTo = useHref('/image-upload');

  return (
    <section className="editorial-page" aria-label="上传图片">
      <Seo title="上传图片" description="压缩上传图片，复制链接用于定稿或其他页面。" url="/image-upload" noindex />
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink dark:text-white">上传图片</h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            图片自动压缩后保存，复制链接即可在
            <Link to="/resume" className="mx-1 underline underline-offset-4">
              定稿
            </Link>
            或其他地方引用。
          </p>
        </div>
        {library.phase === 'ready' && (
          <button
            type="button"
            className="editorial-button min-h-11"
            disabled={!!library.working}
            onClick={() => void library.reload()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            刷新图片
          </button>
        )}
      </header>

      {library.phase === 'loading' && (
        <p className="py-10 text-sm text-zinc-500" role="status">
          正在加载图片…
        </p>
      )}
      {library.phase === 'unauthorized' && (
        <div className="mx-auto max-w-sm py-8 text-sm text-ink dark:text-zinc-100">
          <p className="mb-6 text-zinc-500 dark:text-zinc-400">登录后上传和管理自己的图片。</p>
          <AccountCredentials user={null} onUser={() => void library.reload()} />
          <a
            className="editorial-button mt-3 min-h-11 w-full"
            href={`/api/v1/auth/github/start?return_to=${encodeURIComponent(returnTo)}`}
          >
            使用 GitHub 登录
          </a>
        </div>
      )}
      {library.phase === 'error' && (
        <button type="button" className="editorial-button min-h-11" onClick={() => void library.reload()}>
          <RefreshCw size={15} aria-hidden="true" />
          重新加载
        </button>
      )}

      {library.phase === 'ready' && (
        <>
          <input
            ref={input}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            aria-label="选择上传图片"
            className="sr-only"
            disabled={!!library.working}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void library.upload(files);
            }}
          />
          <button
            type="button"
            disabled={!!library.working}
            className={`flex min-h-40 w-full flex-col items-center justify-center gap-3 rounded-control border border-dashed px-5 py-7 transition-colors disabled:cursor-wait ${
              dragging
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                : 'border-zinc-300 bg-white/40 hover:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/30 dark:hover:border-zinc-500'
            }`}
            onClick={() => input.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              if (!library.working) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              if (!library.working) void library.upload(Array.from(event.dataTransfer.files));
            }}
          >
            {library.working ? (
              <LoaderCircle
                size={24}
                className="animate-spin text-zinc-500 motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <ImagePlus size={26} className="text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            )}
            <span className="text-sm font-medium text-ink dark:text-white">
              {library.working
                ? `${library.working.stage === 'compressing' ? '正在压缩' : '正在上传'} ${library.working.current}/${library.working.total}`
                : '点击选择或拖入图片'}
            </span>
            <span className="max-w-full truncate text-xs text-zinc-500 dark:text-zinc-400">
              {library.working ? library.working.name : 'JPEG / PNG / WebP · 支持多张 · 单张原图不超过 40MB'}
            </span>
          </button>
          <p className="mt-3 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            使用
            <Link to="/image-compress" className="mx-1 underline underline-offset-4">
              图片压缩
            </Link>
            的处理方式。图片库仅自己可见，持有图片链接的人可查看图片。
          </p>

          {library.message && (
            <p role="status" className="mt-4 text-sm text-emerald-700 dark:text-emerald-400">
              {library.message}
            </p>
          )}
          <div className="mb-4 mt-8 flex items-baseline justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
            <h2 className="text-sm font-semibold text-ink dark:text-white">我的图片</h2>
            <span className="text-xs text-zinc-500">{library.images.length} 张</span>
          </div>
          {library.images.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">上传的图片会保存在这里。</p>
          ) : (
            <ul
              className="grid grid-cols-1 gap-x-6 gap-y-8 min-[540px]:grid-cols-2 lg:grid-cols-3"
              aria-label="我的图片"
            >
              {library.images.map((image) => (
                <ImageItem key={`${library.user?.id}:${image.id}`} image={image} />
              ))}
            </ul>
          )}
        </>
      )}
      {library.errors.length > 0 && (
        <ul role="alert" className="mt-4 space-y-1 break-words text-sm text-red-600 dark:text-red-400">
          {library.errors.map((error, index) => (
            <li key={`${index}:${error}`}>{error}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ImageItem({ image }: { image: UploadedImage }) {
  const [copied, setCopied] = useState<'link' | 'markdown' | null>(null);
  const [error, setError] = useState('');
  const url = imageLink(image.id);
  const copy = async (kind: 'link' | 'markdown') => {
    setCopied(null);
    setError('');
    // An empty alt keeps arbitrary filenames from breaking Markdown syntax.
    try {
      const ok = await copyTextToClipboard(kind === 'link' ? url : `![](${url})`);
      if (ok) setCopied(kind);
      else setError('复制失败，请选择下方链接手动复制。');
    } catch {
      setError('复制失败，请选择下方链接手动复制。');
    }
  };
  return (
    <li className="min-w-0">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="flex h-44 items-center justify-center overflow-hidden rounded-control bg-zinc-100 dark:bg-zinc-900"
        aria-label={`查看图片：${image.name}`}
      >
        <img src={url} alt={image.name} loading="lazy" className="h-full w-full object-contain" />
      </a>
      <p className="mt-3 truncate text-sm font-medium text-ink dark:text-white" title={image.name}>
        {image.name}
      </p>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        {formatByteSize(image.originalBytes)} → {formatByteSize(image.bytes)} · {image.width} × {image.height}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="editorial-button min-h-11"
          onClick={() => void copy('link')}
          aria-label={`复制图片链接：${image.name}`}
        >
          {copied === 'link' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied === 'link' ? '已复制链接' : '复制链接'}
        </button>
        <button
          type="button"
          className="editorial-button min-h-11"
          onClick={() => void copy('markdown')}
          aria-label={`复制 Markdown：${image.name}`}
        >
          {copied === 'markdown' ? <Check size={14} aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
          {copied === 'markdown' ? '已复制' : 'Markdown'}
        </button>
      </div>
      <input
        type="text"
        value={url}
        readOnly
        aria-label={`图片链接：${image.name}`}
        onFocus={(event) => event.target.select()}
        className="mt-2 w-full min-w-0 rounded-control border border-zinc-200 bg-transparent px-2 py-2 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
      />
      {copied && (
        <span className="sr-only" role="status">
          已复制{copied === 'link' ? '图片链接' : 'Markdown'}
        </span>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </li>
  );
}
