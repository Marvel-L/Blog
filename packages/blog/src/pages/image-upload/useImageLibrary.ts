import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudError, cloudRequest, type CloudUser } from '@/cloud/api';
import { compressImageInBrowser, detectOutputFormat } from '@/pages/image-compress/compressImage';

export interface UploadedImage {
  id: string;
  name: string;
  contentType: string;
  bytes: number;
  originalBytes: number;
  width: number;
  height: number;
  createdAt: string;
}

type LibraryResponse = { user: CloudUser; images: UploadedImage[] };
type UploadResponse = { user: CloudUser; image: UploadedImage };
type Working = { name: string; stage: 'compressing' | 'uploading'; current: number; total: number };

export const imageLink = (id: string) => new URL(`/api/v1/images/${id}`, window.location.origin).href;

export function useImageLibrary() {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unauthorized' | 'error'>('loading');
  const [user, setUser] = useState<CloudUser | null>(null);
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [working, setWorking] = useState<Working | null>(null);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const generation = useRef(0);
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    ++generation.current;
    read.current?.abort();
    write.current?.abort();
  }, []);

  const load = useCallback(async () => {
    const epoch = ++generation.current;
    read.current?.abort();
    write.current?.abort();
    write.current = null;
    const controller = new AbortController();
    read.current = controller;
    setPhase('loading');
    setUser(null);
    setImages([]);
    setWorking(null);
    setMessage('');
    setErrors([]);
    try {
      const data = await cloudRequest<LibraryResponse>('/images', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      if (controller.signal.aborted || epoch !== generation.current) return;
      setUser(data.user);
      setImages(data.images);
      setPhase('ready');
    } catch (cause) {
      if (controller.signal.aborted || epoch !== generation.current) return;
      if (cause instanceof CloudError && cause.status === 401) {
        setPhase('unauthorized');
      } else {
        setErrors([cause instanceof Error ? cause.message : '图片加载失败，请重试。']);
        setPhase('error');
      }
    }
  }, []);

  useEffect(() => {
    const change = () => void load();
    window.addEventListener('dblog-account-change', change);
    void load();
    return () => {
      cancel();
      window.removeEventListener('dblog-account-change', change);
    };
  }, [load, cancel]);

  const upload = async (files: File[]) => {
    if (!user || phase !== 'ready' || write.current || files.length === 0) return;
    const epoch = generation.current;
    const owner = user.id;
    const controller = new AbortController();
    write.current = controller;
    setMessage('');
    setErrors([]);
    let succeeded = 0;
    const isCurrent = () => epoch === generation.current && !controller.signal.aborted;
    try {
      for (const [index, file] of files.entries()) {
        if (!isCurrent()) return;
        setWorking({ name: file.name, stage: 'compressing', current: index + 1, total: files.length });
        try {
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            throw new Error('请选择 JPEG、PNG 或 WebP 图片。');
          }
          // Reuse the compression tool. WebP becomes PNG to preserve transparency
          // and allow the server to validate and encode with its native codecs.
          const format = detectOutputFormat(file);
          const result = await compressImageInBrowser(file, format === 'webp' ? 'png' : format);
          if (!isCurrent()) return;
          if (result.bytes > 16 * 1024 * 1024) {
            throw new Error('压缩后的图片不能超过 16MB，请缩小图片后重试。');
          }
          setWorking({ name: file.name, stage: 'uploading', current: index + 1, total: files.length });
          const data = await cloudRequest<UploadResponse>('/images', {
            method: 'POST',
            body: result.blob,
            headers: {
              'Content-Type': result.blob.type,
              'X-Upload-User': owner,
              'X-Image-Name': encodeURIComponent(Array.from(file.name).slice(0, 180).join('')),
              'X-Original-Bytes': String(result.originalBytes),
            },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
          });
          if (!isCurrent()) return;
          if (data.user.id !== owner) throw new CloudError(401, '', '账号已变化，请重新登录。');
          setImages((items) => [data.image, ...items.filter((item) => item.id !== data.image.id)]);
          succeeded += 1;
        } catch (cause) {
          if (!isCurrent()) return;
          if (cause instanceof CloudError && cause.status === 401) {
            ++generation.current;
            controller.abort();
            setUser(null);
            setImages([]);
            setWorking(null);
            setMessage('');
            setErrors([]);
            setPhase('unauthorized');
            return;
          }
          setErrors((items) => [
            ...items,
            `${file.name}：${cause instanceof Error ? cause.message : '上传失败，请重试。'}`,
          ]);
        }
      }
      if (isCurrent() && succeeded) setMessage(`已上传 ${succeeded} 张图片，可以复制链接引用。`);
    } finally {
      if (write.current === controller) write.current = null;
      if (isCurrent()) setWorking(null);
    }
  };

  return { phase, user, images, working, message, errors, reload: load, upload };
}
