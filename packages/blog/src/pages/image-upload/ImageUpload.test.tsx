import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compressImageInBrowser, type BrowserCompressResult } from '@/pages/image-compress/compressImage';
import { copyTextToClipboard } from '@/utils/clipboard';
import ImageUpload from './ImageUpload';

vi.mock('@/pages/image-compress/compressImage', async (original) => ({
  ...(await original<typeof import('@/pages/image-compress/compressImage')>()),
  compressImageInBrowser: vi.fn(),
}));
vi.mock('@/utils/clipboard', () => ({ copyTextToClipboard: vi.fn() }));

const alice = { id: '10000000-0000-4000-8000-000000000001', login: 'alice', name: 'Alice' };
const bob = { id: '10000000-0000-4000-8000-000000000002', login: 'bob', name: 'Bob' };
const image = {
  id: 'a'.repeat(43),
  name: '配图.png',
  contentType: 'image/png',
  bytes: 400,
  originalBytes: 1000,
  width: 800,
  height: 600,
  createdAt: '2026-12-06T10:00:00Z',
};
const result: BrowserCompressResult = {
  blob: new Blob(['compressed-only'], { type: 'image/png' }),
  bytes: 15,
  originalBytes: 1000,
  width: 800,
  height: 600,
  format: 'png',
  filename: '配图-compressed.png',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const request = vi.fn<typeof fetch>();
let owner = alice;
let stored = [image];
function mount() {
  return render(
    <MemoryRouter>
      <ImageUpload />
    </MemoryRouter>,
  );
}
function select(files = [new File(['original'], '配图.png', { type: 'image/png' })]) {
  fireEvent.change(screen.getByLabelText('选择上传图片'), { target: { files } });
}
beforeEach(() => {
  owner = alice;
  stored = [image];
  request.mockReset();
  request.mockImplementation(async (_, init) =>
    init?.method === 'POST' ? json({ user: owner, image }, 201) : json({ user: owner, images: stored }),
  );
  vi.stubGlobal('fetch', request);
  vi.mocked(compressImageInBrowser).mockReset().mockResolvedValue(result);
  vi.mocked(copyTextToClipboard).mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllGlobals());

it('renders an anonymous SSR shell and requires login before showing uploads or the image library', async () => {
  request.mockResolvedValue(json({}, 401));
  const html = renderToString(
    <MemoryRouter>
      <ImageUpload />
    </MemoryRouter>,
  );
  expect(request).not.toHaveBeenCalled();
  expect(html).not.toContain('配图.png');
  mount();
  expect(await screen.findByText('登录后上传和管理自己的图片。')).toBeInTheDocument();
  expect(screen.queryByLabelText('选择上传图片')).not.toBeInTheDocument();
  expect(screen.queryByRole('list', { name: '我的图片' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '使用 GitHub 登录' })).toHaveAttribute(
    'href',
    '/api/v1/auth/github/start?return_to=%2Fimage-upload',
  );
});

it('waits for the existing compressor and sends only its output blob with the current owner', async () => {
  let finish!: (value: BrowserCompressResult) => void;
  vi.mocked(compressImageInBrowser).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mount();
  await screen.findByLabelText('选择上传图片');
  select();
  await screen.findByText('正在压缩 1/1');
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => finish(result));
  await screen.findByText('已上传 1 张图片，可以复制链接引用。');
  const upload = request.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(upload[1]?.body).toBe(result.blob);
  expect(upload[1]?.headers).toMatchObject({
    'Content-Type': 'image/png',
    'X-Upload-User': alice.id,
    'X-Original-Bytes': '1000',
    'X-Image-Name': encodeURIComponent('配图.png'),
  });
  expect(screen.getAllByRole('link', { name: '查看图片：配图.png' })).toHaveLength(1);
});

it('copies an absolute image URL and Markdown suitable for the draft editor', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '复制图片链接：配图.png' }));
  await waitFor(() =>
    expect(copyTextToClipboard).toHaveBeenCalledWith(`${window.location.origin}/api/v1/images/${image.id}`),
  );
  fireEvent.click(screen.getByRole('button', { name: '复制 Markdown：配图.png' }));
  await waitFor(() =>
    expect(copyTextToClipboard).toHaveBeenCalledWith(`![](${window.location.origin}/api/v1/images/${image.id})`),
  );
  vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false);
  fireEvent.click(screen.getByRole('button', { name: '复制图片链接：配图.png' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('复制失败');
});

it('does not upload a failed compression and continues with the next file in a batch', async () => {
  vi.mocked(compressImageInBrowser).mockRejectedValueOnce(new Error('压缩失败'));
  mount();
  await screen.findByLabelText('选择上传图片');
  select([new File(['bad'], '坏图.png', { type: 'image/png' }), new File(['good'], '配图.png', { type: 'image/png' })]);
  await screen.findByText('已上传 1 张图片，可以复制链接引用。');
  expect(screen.getByRole('alert')).toHaveTextContent('坏图.png：压缩失败');
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('compresses WebP as PNG to preserve transparency, and rejects unsupported files', async () => {
  mount();
  await screen.findByLabelText('选择上传图片');
  const webp = new File(['webp'], '透明.webp', { type: 'image/webp' });
  select([webp]);
  await screen.findByText('已上传 1 张图片，可以复制链接引用。');
  expect(compressImageInBrowser).toHaveBeenCalledWith(webp, 'png');
  select([new File(['<svg/>'], 'vector.svg', { type: 'image/svg+xml' })]);
  expect(await screen.findByRole('alert')).toHaveTextContent('请选择 JPEG、PNG 或 WebP');
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('blocks storage when the compressed result exceeds the server limit', async () => {
  vi.mocked(compressImageInBrowser).mockResolvedValueOnce({ ...result, bytes: 16 * 1024 * 1024 + 1 });
  mount();
  await screen.findByLabelText('选择上传图片');
  select();
  expect(await screen.findByRole('alert')).toHaveTextContent('压缩后的图片不能超过 16MB');
  expect(request).toHaveBeenCalledTimes(1);
});

it('discards pending compression and the previous library immediately on account change', async () => {
  let finish!: (value: BrowserCompressResult) => void;
  vi.mocked(compressImageInBrowser).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mount();
  await screen.findByLabelText('选择上传图片');
  select();
  owner = bob;
  stored = [];
  act(() => window.dispatchEvent(new Event('dblog-account-change')));
  await screen.findByText('上传的图片会保存在这里。');
  await act(async () => finish(result));
  expect(screen.queryByText('配图.png')).not.toBeInTheDocument();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});

it('ignores a late upload response after an account change and aborts the old request', async () => {
  let finish!: (value: Response) => void;
  request.mockImplementation(async (_, init) =>
    init?.method === 'POST'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : json({ user: owner, images: stored }),
  );
  mount();
  await screen.findByLabelText('选择上传图片');
  select();
  await waitFor(() => expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true));
  const signal = request.mock.calls.find(([, init]) => init?.method === 'POST')![1]?.signal;
  owner = bob;
  stored = [];
  act(() => window.dispatchEvent(new Event('dblog-account-change')));
  await screen.findByText('上传的图片会保存在这里。');
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(json({ user: alice, image }, 201)));
  expect(screen.queryByText('配图.png')).not.toBeInTheDocument();
});

it('clears the library if a session expires during upload and reloads stored images after reopening', async () => {
  const first = mount();
  await screen.findByRole('link', { name: '查看图片：配图.png' });
  first.unmount();
  mount();
  await screen.findByLabelText('选择上传图片');
  request.mockResolvedValueOnce(json({}, 401));
  select();
  await screen.findByText('登录后上传和管理自己的图片。');
  expect(screen.queryByRole('list', { name: '我的图片' })).not.toBeInTheDocument();
});
