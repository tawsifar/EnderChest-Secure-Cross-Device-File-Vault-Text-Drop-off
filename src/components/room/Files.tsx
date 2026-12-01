'use client';
import {
  Archive, Download, Eye, File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, Flame, FolderUp,
  Hourglass, Printer, Radio, RotateCcw, Send, Trash2, Upload, WifiOff, X,
} from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { useI18n } from '@/client/i18n';
import { pref } from '@/client/store';
import { imagesToPdf, isImage, printBlob } from '@/client/tools';
import { assemble, getDownload, saveBlob, saveUrl } from '@/client/transfer';
import type { FileView } from '@/client/types';
import { makeZip } from '@shared/zip';
import { call } from '@/client/api';
import { useRoom } from '../Room';
import { Empty, Modal, Progress, Spinner, formatBytes, useTimeAgo, useUi } from '../ui';

const kindOf = (mime: string) =>
  mime.startsWith('image/') ? 'image'
    : mime.startsWith('video/') ? 'video'
      : mime.startsWith('audio/') ? 'audio'
        : mime === 'application/pdf' ? 'pdf'
          : mime.startsWith('text/') || /json|xml|javascript|csv|markdown|yaml/.test(mime) ? 'text'
            : 'other';

function TypeIcon({ mime }: { mime: string }) {
  const k = kindOf(mime);
  const Icon = k === 'image' ? FileImage : k === 'video' ? FileVideo : k === 'audio' ? FileAudio : k === 'pdf' ? FileText : k === 'text' ? FileCode : /zip|rar|7z|tar|gzip/.test(mime) ? FileArchive : FileIcon;
  return <Icon size={18} className="shrink-0 text-teal-300" aria-hidden />;
}

type Preview = { file: FileView; kind: string; src?: string; text?: string };

export default function Files() {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const ago = useTimeAgo();
  const room = useRoom();
  const { files, trash, can, key, query, status, uploads } = room;
  const [dragging, setDragging] = useState(false);
  const [compress, setCompress] = useState(() => pref.get('compress') === '1');
  const [limit, setLimit] = useState<number | null>(null);
  const [expiry, setExpiry] = useState<number | null>(null);
  const [busy, setBusy] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [direct, setDirect] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const visible = files.filter((f) => !q || f.displayName.toLowerCase().includes(q));
  const tooBig = (f: File) => f.size > status.limits.maxFileBytes;

  const start = (list: File[]) => {
    const ok = list.filter((f) => !tooBig(f));
    if (ok.length < list.length) toast(t('Some files are larger than the {size} limit.', { size: formatBytes(status.limits.maxFileBytes) }), 'error');
    if (ok.length) room.upload(ok, { compress, maxDownloads: limit, expiresHours: expiry });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (can.upload) start([...e.dataTransfer.files]);
  };

  const withProgress = async <T,>(f: FileView, fn: (p: (loaded: number, total: number) => void) => Promise<T>) => {
    setBusy((b) => ({ ...b, [f.id]: 0 }));
    try {
      return await fn((loaded, total) => setBusy((b) => ({ ...b, [f.id]: total ? loaded / total : 0 })));
    } finally {
      setBusy(({ [f.id]: _, ...rest }) => rest);
    }
  };

  const confirmLimited = async (f: FileView) =>
    f.max_downloads === null ||
    confirm({
      title: t('Limited downloads'),
      body: t('This file can be opened {n} more time(s). Opening it now uses one.', { n: f.max_downloads - f.downloads }),
      confirm: t('Continue'),
    });

  const fetchBlob = (f: FileView, isPreview = false) =>
    withProgress(f, async (p) => assemble(await getDownload(f.id, isPreview), f.displayMime, key, p));

  const download = async (f: FileView) => {
    if (!(await confirmLimited(f))) return;
    try {
      if (!key) {
        const info = await getDownload(f.id);
        if (info.direct) return saveUrl(info.direct, f.displayName);
        saveBlob(await withProgress(f, (p) => assemble(info, f.displayMime, null, p)), f.displayName);
      } else saveBlob(await fetchBlob(f), f.displayName);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const openPreview = async (f: FileView) => {
    if (!(await confirmLimited(f))) return;
    const kind = kindOf(f.displayMime);
    try {
      if (kind === 'text') {
        const blob = await fetchBlob(f, true);
        return setPreview({ file: f, kind, text: (await blob.slice(0, 200_000).text()) + (blob.size > 200_000 ? '\n…' : '') });
      }
      if (!key && f.parts === 1 && kind !== 'pdf') {
        const info = await getDownload(f.id, true);
        return setPreview({ file: f, kind, src: info.urls[0] });
      }
      setPreview({ file: f, kind, src: URL.createObjectURL(await fetchBlob(f, true)) });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const print = async (f: FileView) => {
    if (!(await confirmLimited(f))) return;
    try {
      printBlob(await fetchBlob(f, true));
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const remove = async (f: FileView) => {
    try {
      await call(`/api/files/${f.id}`, { method: 'DELETE' });
      toast(t('Moved to trash. You can restore it for {h} hours.', { h: status.limits.trashHours }));
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const restore = async (f: FileView) => {
    try {
      await call(`/api/files/${f.id}/restore`, { body: {} });
      toast(t('Restored {name}', { name: f.displayName }), 'success');
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const zip = async () => {
    const list = (selected.size ? visible.filter((f) => selected.has(f.id)) : visible).filter((f) => f.max_downloads === null);
    if (!list.length) return toast(t('Nothing to zip. Files with download limits are skipped.'));
    const total = list.reduce((s, f) => s + f.size, 0);
    if (total > 2 * 1024 ** 3) return toast(t('That’s over 2 GB. Download fewer files at once.'), 'error');
    try {
      setBusy((b) => ({ ...b, zip: 0 }));
      const entries = [];
      let done = 0;
      for (const f of list) {
        const blob = await assemble(await getDownload(f.id), f.displayMime, key);
        entries.push({ name: f.displayName, data: new Uint8Array(await blob.arrayBuffer()), date: new Date(f.created_at) });
        done += f.size;
        setBusy((b) => ({ ...b, zip: done / total }));
      }
      saveBlob(new Blob([makeZip(entries) as BlobPart], { type: 'application/zip' }), `enderchest-${new Date().toISOString().slice(0, 10)}.zip`);
      setSelected(new Set());
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(({ zip: _, ...rest }) => rest);
    }
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const others = status.devices.filter((d) => d.online && d.id !== status.me.sessionId);

  return (
    <div className="flex flex-col gap-5" onDragOver={(e) => (e.preventDefault(), setDragging(true))} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      {can.upload && (
        <section className="flex flex-col gap-3">
          {!status.limits.uploadsEnabled && (
            <p className="rounded-md border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">{t('Uploads are paused right now.')}</p>
          )}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
              dragging ? 'border-teal-300 bg-teal-500/10' : 'border-teal-500/30 bg-black/30 hover:border-teal-400/60 hover:bg-black/40'
            }`}
          >
            <Upload size={28} className="text-teal-300" />
            <span className="font-mono text-sm text-white">{t('Drop files here or tap to choose')}</span>
            <span className="text-xs text-slate-400">
              {t('You can also paste a screenshot. Max {size} per file.', { size: formatBytes(status.limits.maxFileBytes) })}
            </span>
          </button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => (start([...(e.target.files ?? [])]), (e.target.value = ''))} />
          <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(e) => (start([...(e.target.files ?? [])]), (e.target.value = ''))} />
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={async (e) => {
              const imgs = [...(e.target.files ?? [])].filter(isImage);
              e.target.value = '';
              if (!imgs.length) return;
              toast(t('Making a PDF from {n} photo(s)…', { n: imgs.length }));
              try {
                start([await imagesToPdf(imgs)]);
              } catch {
                toast(t('Couldn’t read one of the photos.'), 'error');
              }
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => folderInput.current?.click()}>
              <FolderUp size={14} /> {t('Folder')}
            </button>
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => photoInput.current?.click()}>
              <FileText size={14} /> {t('Photos → PDF')}
            </button>
            {can.read && others.length > 0 && room.directReady && (
              <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setDirect(true)}>
                <Radio size={14} /> {t('Send directly')}
              </button>
            )}
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 font-mono text-xs text-slate-400">
              <input
                type="checkbox"
                className="accent-teal-500"
                checked={compress}
                onChange={(e) => (setCompress(e.target.checked), pref.set('compress', e.target.checked ? '1' : '0'))}
              />
              {t('Shrink photos')}
            </label>
            <select className="field w-auto py-1.5 text-xs" value={limit ?? ''} onChange={(e) => setLimit(e.target.value ? Number(e.target.value) : null)} aria-label={t('Download limit')}>
              <option value="">{t('Unlimited downloads')}</option>
              <option value="1">{t('Burn after 1 download')}</option>
              <option value="3">{t('Max {n} downloads', { n: 3 })}</option>
              <option value="10">{t('Max {n} downloads', { n: 10 })}</option>
            </select>
            <select className="field w-auto py-1.5 text-xs" value={expiry ?? ''} onChange={(e) => setExpiry(e.target.value ? Number(e.target.value) : null)} aria-label={t('File expiry')}>
              <option value="">{t('Keep with chest')}</option>
              <option value="1">{t('Delete after 1 hour')}</option>
              <option value="24">{t('Delete after 1 day')}</option>
              <option value="168">{t('Delete after 7 days')}</option>
            </select>
          </div>
        </section>
      )}

      {uploads.length > 0 && (
        <section className="flex flex-col gap-2" aria-label={t('Uploads')}>
          {uploads.map((u) => (
            <div key={u.id} className="slot flex items-center gap-3 rounded-md px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs text-white">{u.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-slate-400">
                    {u.state === 'done' ? t('Done') : u.state === 'error' ? t('Failed') : u.state === 'cancelled' ? t('Cancelled') : u.offline ? t('Waiting for connection…') : `${formatBytes(u.loaded)} / ${formatBytes(u.size)}`}
                  </span>
                </div>
                {u.state === 'uploading' && (
                  <div className="mt-1.5 flex items-center gap-2">
                    {u.offline && <WifiOff size={12} className="text-amber-300" />}
                    <Progress value={u.size ? u.loaded / u.size : 0} label={u.name} />
                  </div>
                )}
                {u.error && <p className="mt-1 text-[11px] text-red-300">{u.error}</p>}
              </div>
              {u.state === 'uploading' && (
                <button className="icon-btn p-1" onClick={() => u.abort.abort()} aria-label={t('Cancel upload')}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {uploads.some((u) => u.state !== 'uploading') && (
            <button className="self-end font-mono text-[11px] text-slate-500 hover:text-slate-300" onClick={room.clearUploads}>
              {t('Clear finished')}
            </button>
          )}
        </section>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="font-mono text-xs tracking-wide text-slate-400 uppercase">
            {can.read ? t('Files ({n})', { n: visible.length }) : t('Your uploads')}
          </h2>
          {can.read && visible.length > 0 && (
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={zip} disabled={'zip' in busy}>
              {'zip' in busy ? <Spinner /> : <Archive size={14} />}
              {selected.size ? t('Download {n} as ZIP', { n: selected.size }) : t('Download all as ZIP')}
            </button>
          )}
        </div>
        {'zip' in busy && <Progress value={busy.zip} label="ZIP" />}
        {visible.length === 0 ? (
          <Empty icon={<FileIcon size={28} />} title={q ? t('No files match your search.') : t('No files yet.')} hint={can.upload ? t('Files you add show up on every device instantly.') : undefined} />
        ) : (
          <ul className="flex flex-col gap-1.5">
            {visible.map((f) => {
              const kind = kindOf(f.displayMime);
              const left = f.max_downloads !== null ? f.max_downloads - f.downloads : null;
              return (
                <li key={f.id} className="slot animate-rise flex items-center gap-3 rounded-md px-3 py-2.5">
                  {can.read && (
                    <input type="checkbox" className="accent-teal-500" checked={selected.has(f.id)} onChange={() => toggle(f.id)} aria-label={t('Select {name}', { name: f.displayName })} />
                  )}
                  <TypeIcon mime={f.displayMime} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm text-white" title={f.displayName}>
                      {f.displayName.includes('/') && <span className="text-slate-500">{f.displayName.slice(0, f.displayName.lastIndexOf('/') + 1)}</span>}
                      {f.displayName.split('/').pop()}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-slate-500">
                      <span>{formatBytes(f.size)}</span>
                      <span>{f.uploader_label}</span>
                      <span>{ago(f.created_at)}</span>
                      {left !== null && (
                        <span className="flex items-center gap-1 text-amber-300">
                          <Flame size={11} /> {t('{n} download(s) left', { n: left })}
                        </span>
                      )}
                      {f.expires_at && (
                        <span className="flex items-center gap-1 text-amber-300">
                          <Hourglass size={11} /> {t('expires {when}', { when: ago(f.expires_at) })}
                        </span>
                      )}
                    </p>
                    {f.id in busy && (
                      <div className="mt-1.5">
                        <Progress value={busy[f.id]} label={f.displayName} />
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {can.read && kind !== 'other' && (
                      <button className="icon-btn p-1.5" onClick={() => openPreview(f)} aria-label={t('Preview')} title={t('Preview')}>
                        <Eye size={15} />
                      </button>
                    )}
                    {can.read && (kind === 'pdf' || kind === 'image') && (
                      <button className="icon-btn hidden p-1.5 sm:inline-flex" onClick={() => print(f)} aria-label={t('Print')} title={t('Print')}>
                        <Printer size={15} />
                      </button>
                    )}
                    {can.read && (
                      <button className="icon-btn p-1.5" onClick={() => download(f)} aria-label={t('Download')} title={t('Download')}>
                        <Download size={15} />
                      </button>
                    )}
                    {(can.edit || f.uploaded_by === status.me.sessionId) && (
                      <button className="icon-btn p-1.5 hover:text-red-300" onClick={() => remove(f)} aria-label={t('Delete')} title={t('Delete')}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {can.edit && trash.length > 0 && (
        <section>
          <button className="font-mono text-xs text-slate-400 hover:text-white" onClick={() => setShowTrash((s) => !s)} aria-expanded={showTrash}>
            <Trash2 size={12} className="mr-1 inline" /> {t('Trash ({n})', { n: trash.length })}
          </button>
          {showTrash && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {trash.map((f) => (
                <li key={f.id} className="slot flex items-center gap-3 rounded-md px-3 py-2 opacity-80">
                  <TypeIcon mime={f.displayMime} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm text-slate-300 line-through decoration-slate-600">{f.displayName}</p>
                    <p className="font-mono text-[11px] text-slate-500">{t('Gone for good {when}', { when: ago(f.purge_at!) })}</p>
                  </div>
                  <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => restore(f)}>
                    <RotateCcw size={13} /> {t('Restore')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Modal
        open={!!preview}
        wide
        title={preview?.file.displayName.split('/').pop() ?? ''}
        onClose={() => {
          if (preview?.src?.startsWith('blob:')) URL.revokeObjectURL(preview.src);
          setPreview(null);
        }}
      >
        {preview && (
          <div className="flex max-h-[75vh] justify-center overflow-auto">
            {preview.kind === 'image' && (
              <img src={preview.src} alt={preview.file.displayName} className="max-h-[72vh] max-w-full object-contain" />
            )}
            {preview.kind === 'video' && <video src={preview.src} controls className="max-h-[72vh] max-w-full" />}
            {preview.kind === 'audio' && <audio src={preview.src} controls className="w-full" />}
            {preview.kind === 'pdf' && <iframe src={preview.src} title={preview.file.displayName} className="h-[72vh] w-full rounded bg-white" />}
            {preview.kind === 'text' && <pre className="slot w-full overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap text-slate-200">{preview.text}</pre>}
          </div>
        )}
      </Modal>

      <DirectSend open={direct} onClose={() => setDirect(false)} />
    </div>
  );
}

function DirectSend({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const room = useRoom();
  const others = room.status.devices.filter((d) => d.online && d.id !== room.status.me.sessionId);
  const [to, setTo] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!file || !to) return;
    setSending(true);
    try {
      await room.sendDirect(file, to);
      toast(t('Sent {name} directly.', { name: file.name }), 'success');
      onClose();
    } catch (err) {
      toast(t((err as Error).message), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t('Send directly')}>
      <p className="mb-4 text-sm text-slate-400">
        {t('The file goes straight to the other device without being stored. Both devices must stay open. Works best on the same Wi-Fi.')}
      </p>
      <label className="label" htmlFor="direct-to">
        {t('Send to')}
      </label>
      <select id="direct-to" className="field mb-4" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">{t('Choose a device')}</option>
        {others.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
      <label className="label" htmlFor="direct-file">
        {t('File')}
      </label>
      <input id="direct-file" type="file" className="field mb-5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <div className="flex justify-end">
        <button className="btn-primary" disabled={!file || !to || sending} onClick={send}>
          {sending ? <Spinner /> : <Send size={15} />} {t('Send')}
        </button>
      </div>
    </Modal>
  );
}
