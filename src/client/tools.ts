'use client';
import { makePdf, type JpegPage } from '@shared/pdf';

async function toJpeg(file: Blob, maxDim: number, quality: number) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // JPEG has no alpha
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob>((r, j) => canvas.toBlob((b) => (b ? r(b) : j(new Error('encode failed'))), 'image/jpeg', quality));
  return { blob, width, height };
}

export const isImage = (f: { type: string }) => /^image\/(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(f.type);

/** Shrinks a photo to at most 2560px on its long side, as JPEG. Keeps the original if that's smaller. */
export async function compressImage(file: File) {
  const { blob } = await toJpeg(file, 2560, 0.82);
  if (blob.size >= file.size) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}

/** Combines photos into one A4 PDF, one photo per page. */
export async function imagesToPdf(files: File[]) {
  const pages: JpegPage[] = [];
  for (const f of files) {
    const { blob, width, height } = await toJpeg(f, 2000, 0.85);
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width, height });
  }
  return new File([makePdf(pages) as BlobPart], `photos-${new Date().toISOString().slice(0, 10)}.pdf`, { type: 'application/pdf' });
}

/** Opens the browser print dialog for a PDF or image. */
export function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.src = blob.type.startsWith('image/') ? 'about:blank' : url;
  document.body.appendChild(frame);
  const go = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => (frame.remove(), URL.revokeObjectURL(url)), 60_000);
  };
  if (blob.type.startsWith('image/')) {
    const doc = frame.contentDocument!;
    const img = doc.createElement('img');
    img.style.cssText = 'max-width:100%;max-height:100vh;display:block;margin:auto';
    img.onload = go;
    img.src = url;
    doc.body.style.margin = '0';
    doc.body.appendChild(img);
  } else frame.onload = go;
}
