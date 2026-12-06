import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compressImageInBrowser } from './compressImage';

const drawImage = vi.fn();
const fillRect = vi.fn();
const toBlob = vi.fn();
let sourceWidth: number;
let sourceHeight: number;

beforeEach(() => {
  sourceWidth = 2400;
  sourceHeight = 1400;
  drawImage.mockReset();
  fillRect.mockReset();
  const NativeURL = URL;
  vi.stubGlobal(
    'URL',
    class extends NativeURL {
      static override createObjectURL = vi.fn(() => 'blob:test-image');
      static override revokeObjectURL = vi.fn();
    },
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = sourceWidth;
      naturalHeight = sourceHeight;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  const canvas = HTMLCanvasElement.prototype as unknown as {
    getContext(contextId: '2d'): CanvasRenderingContext2D | null;
  };
  vi.spyOn(canvas, 'getContext').mockReturnValue({
    drawImage,
    fillRect,
    fillStyle: '',
  } as unknown as CanvasRenderingContext2D);
  toBlob.mockReset().mockImplementation((callback: BlobCallback, mime: string) => {
    callback(new Blob(['encoded pixels'], { type: mime }));
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(toBlob);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('scales original images to 1920px before encoding with the existing JPEG quality', async () => {
  const file = new File(['original'], 'photo.jpg', { type: 'image/jpeg' });
  const result = await compressImageInBrowser(file);
  expect(result).toMatchObject({ width: 1920, height: 1120, format: 'jpeg', originalBytes: file.size });
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1920, 1120);
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.82);
  expect(result.blob.type).toBe('image/jpeg');
});

it('uses PNG for uploaded WebP without painting over transparency, while keeping the tool default WebP format', async () => {
  const file = new File(['webp'], 'transparent.webp', { type: 'image/webp' });
  const upload = await compressImageInBrowser(file, 'png');
  expect(upload.blob.type).toBe('image/png');
  expect(upload.filename).toBe('transparent-compressed.png');
  expect(fillRect).not.toHaveBeenCalled();
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png', undefined);
  const local = await compressImageInBrowser(file);
  expect(local.format).toBe('webp');
  expect(toBlob).toHaveBeenLastCalledWith(expect.any(Function), 'image/webp', 0.8);
});

it('rejects oversized originals and excessive pixels before drawing or encoding', async () => {
  const file = new File(['original'], 'large.png', { type: 'image/png' });
  Object.defineProperty(file, 'size', { value: 40 * 1024 * 1024 + 1 });
  await expect(compressImageInBrowser(file)).rejects.toThrow('上限 40MB');
  sourceWidth = 10000;
  sourceHeight = 10000;
  await expect(compressImageInBrowser(new File(['image'], 'many-pixels.png'))).rejects.toThrow('图片像素过多');
  expect(drawImage).not.toHaveBeenCalled();
  expect(toBlob).not.toHaveBeenCalled();
});
