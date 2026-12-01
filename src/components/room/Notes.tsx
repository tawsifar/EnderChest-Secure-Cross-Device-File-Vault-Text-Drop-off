'use client';
import { ClipboardCopy, ClipboardPaste, Copy, Flame, History, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ApiError, call } from '@/client/api';
import { decryptText } from '@/client/e2e';
import { useI18n } from '@/client/i18n';
import type { Snippet } from '@/client/types';
import { LIMITS } from '@shared/constants';
import { highlight } from '@shared/highlight';
import { useRoom } from '../Room';
import { Empty, Modal, Spinner, useTimeAgo, useUi } from '../ui';

function Highlighted({ text }: { text: string }) {
  return (
    <>
      {highlight(text).map((tok, i) =>
        tok.kind === 'link' ? (
          <a key={i} href={tok.text} target="_blank" rel="noopener noreferrer nofollow" className="tok-link">
            {tok.text}
          </a>
        ) : tok.kind === 'txt' ? (
          tok.text
        ) : (
          <span key={i} className={`tok-${tok.kind}`}>
            {tok.text}
          </span>
        ),
      )}
    </>
  );
}

type Draft = { id: string | null; title: string; body: string; baseVersion: number; burn: boolean };
type Conflict = { title: string; body: string; version: number; author_label: string | null; created_at?: string };

export default function Notes() {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const ago = useTimeAgo();
  const room = useRoom();
  const { snippets, can, query, encrypt, key } = room;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [history, setHistory] = useState<{ id: string; versions: Conflict[] } | null>(null);
  const [revealed, setRevealed] = useState<{ title: string; body: string } | null>(null);

  const q = query.trim().toLowerCase();
  const visible = snippets.filter((s) => !q || `${s.title}\n${s.body}`.toLowerCase().includes(q));

  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('Copied to clipboard')));

  const save = async (d: Draft, base = d.baseVersion) => {
    setSaving(true);
    try {
      const body = { title: await encrypt(d.title), body: await encrypt(d.body) };
      if (d.id) await call(`/api/snippets/${d.id}`, { method: 'PATCH', body: { ...body, baseVersion: base } });
      else await call('/api/snippets', { body: { ...body, burn: d.burn } });
      setDraft(null);
      setConflict(null);
      room.reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data.current) {
        const c = err.data.current as Conflict;
        setConflict({ ...c, title: key ? await decryptText(key, c.title) : c.title, body: key ? await decryptText(key, c.body) : c.body });
      } else toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (s: Snippet) => {
    if (!(await confirm({ title: t('Delete note?'), body: t('This removes it from every device.'), confirm: t('Delete'), danger: true }))) return;
    await call(`/api/snippets/${s.id}`, { method: 'DELETE' }).catch((e) => toast(e.message, 'error'));
    room.reload();
  };

  const reveal = async (s: Snippet) => {
    if (!(await confirm({ title: t('Reveal secret note?'), body: t('It will be deleted for everyone as soon as you open it.'), confirm: t('Reveal') }))) return;
    try {
      const r = await call<{ title: string; body: string }>(`/api/snippets/${s.id}/reveal`, { body: {} });
      setRevealed({ title: key ? await decryptText(key, r.title) : r.title, body: key ? await decryptText(key, r.body) : r.body });
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const showHistory = async (s: Snippet) => {
    try {
      const { versions } = await call<{ versions: Conflict[] }>(`/api/snippets/${s.id}`);
      setHistory({
        id: s.id,
        versions: key ? await Promise.all(versions.map(async (v) => ({ ...v, title: await decryptText(key, v.title), body: await decryptText(key, v.body) }))) : versions,
      });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const pushClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return toast(t('Your clipboard is empty.'));
      await save({ id: null, title: t('Clipboard'), body: text.slice(0, LIMITS.snippetMax), baseVersion: 0, burn: false });
      toast(t('Clipboard sent to the chest.'), 'success');
    } catch {
      toast(t('Allow clipboard access, or paste into a new note.'), 'error');
    }
  };

  const latest = snippets.find((s) => !s.burn);

  return (
    <div className="flex flex-col gap-4">
      {can.edit && (
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => setDraft({ id: null, title: '', body: '', baseVersion: 0, burn: false })}>
            <Plus size={15} /> {t('New note')}
          </button>
          <button className="btn-ghost" onClick={() => setDraft({ id: null, title: '', body: '', baseVersion: 0, burn: true })}>
            <Flame size={15} /> {t('Secret note')}
          </button>
          <button className="btn-ghost" onClick={pushClipboard} title={t('Send what’s on your clipboard to every device')}>
            <ClipboardPaste size={15} /> {t('Send clipboard')}
          </button>
          {latest && (
            <button className="btn-ghost" onClick={() => copy(latest.body)} title={t('Copy the newest note')}>
              <ClipboardCopy size={15} /> {t('Copy latest')}
            </button>
          )}
        </div>
      )}

      {draft && (
        <form
          className="slot animate-rise flex flex-col gap-3 rounded-lg p-3"
          onSubmit={(e) => {
            e.preventDefault();
            save(draft);
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 's') {
              e.preventDefault();
              save(draft);
            }
          }}
        >
          {draft.burn && (
            <p className="flex items-center gap-1.5 font-mono text-xs text-amber-300">
              <Flame size={13} /> {t('Secret note: deleted for everyone after it’s read once.')}
            </p>
          )}
          <input className="field" placeholder={t('Title (optional)')} value={draft.title} maxLength={200} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea
            className="field min-h-48 resize-y leading-relaxed"
            placeholder={t('Paste a link, code, a command or anything else…')}
            value={draft.body}
            maxLength={LIMITS.snippetMax}
            autoFocus
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500">
              {draft.body.length.toLocaleString()} / {LIMITS.snippetMax.toLocaleString()}
            </span>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost" onClick={() => (setDraft(null), setConflict(null))}>
                <X size={15} /> {t('Cancel')}
              </button>
              <button className="btn-primary" disabled={saving || (!draft.body.trim() && !draft.title.trim())}>
                {saving ? <Spinner /> : <Save size={15} />} {t('Save')}
              </button>
            </div>
          </div>
          {conflict && (
            <div className="rounded-md border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-100" role="alert">
              <p className="mb-2">{t('{who} changed this note on another device while you were editing.', { who: conflict.author_label || t('Someone') })}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => (setDraft({ ...draft, title: conflict.title, body: conflict.body, baseVersion: conflict.version }), setConflict(null))}>
                  {t('Load their version')}
                </button>
                <button type="button" className="btn-danger px-2.5 py-1.5 text-xs" onClick={() => save(draft, conflict.version)}>
                  {t('Overwrite with mine')}
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      {visible.length === 0 && !draft ? (
        <Empty icon={<Pencil size={28} />} title={q ? t('No notes match your search.') : t('No notes yet.')} hint={t('Notes are perfect for links, codes and commands you need on another device.')} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visible.map((s) =>
            s.burn ? (
              <li key={s.id} className="slot flex flex-col items-start gap-3 rounded-lg border-amber-500/20 p-4">
                <p className="flex items-center gap-2 font-mono text-sm text-amber-200">
                  <Flame size={15} /> {t('Secret note')}
                </p>
                <p className="text-xs text-slate-400">{t('From {who}, {when}. It disappears after one read.', { who: s.author_label || '?', when: ago(s.created_at) })}</p>
                <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => reveal(s)}>
                  {t('Reveal')}
                </button>
              </li>
            ) : (
              <li key={s.id} className="slot animate-rise flex min-w-0 flex-col rounded-lg">
                <div className="flex items-center justify-between gap-2 border-b border-white/5 px-3 py-2">
                  <p className="truncate font-mono text-sm text-white">{s.title || t('Untitled')}</p>
                  <div className="flex shrink-0 gap-1">
                    <button className="icon-btn p-1.5" onClick={() => copy(s.body)} aria-label={t('Copy')} title={t('Copy')}>
                      <Copy size={14} />
                    </button>
                    {can.edit && (
                      <button className="icon-btn p-1.5" onClick={() => (setConflict(null), setDraft({ id: s.id, title: s.title, body: s.body, baseVersion: s.version, burn: false }))} aria-label={t('Edit')} title={t('Edit')}>
                        <Pencil size={14} />
                      </button>
                    )}
                    {s.version > 1 && (
                      <button className="icon-btn p-1.5" onClick={() => showHistory(s)} aria-label={t('History')} title={t('History')}>
                        <History size={14} />
                      </button>
                    )}
                    {can.edit && (
                      <button className="icon-btn p-1.5 hover:text-red-300" onClick={() => remove(s)} aria-label={t('Delete')} title={t('Delete')}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
                <pre className="max-h-72 overflow-auto px-3 py-2.5 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap text-slate-200">
                  <Highlighted text={s.body} />
                </pre>
                <p className="mt-auto border-t border-white/5 px-3 py-1.5 font-mono text-[11px] text-slate-500">
                  {s.author_label} · {ago(s.updated_at)} {s.version > 1 && `· v${s.version}`}
                </p>
              </li>
            ),
          )}
        </ul>
      )}

      <Modal open={!!history} onClose={() => setHistory(null)} title={t('Version history')} wide>
        <ul className="flex max-h-[65vh] flex-col gap-2 overflow-auto">
          {history?.versions.map((v) => (
            <li key={v.version} className="slot rounded-md p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-400">
                  v{v.version} · {v.author_label} · {v.created_at && ago(v.created_at)}
                </span>
                {can.edit && (
                  <button
                    className="btn-ghost px-2 py-1 text-xs"
                    onClick={() => {
                      const current = snippets.find((s) => s.id === history.id);
                      if (current) setDraft({ id: current.id, title: v.title, body: v.body, baseVersion: current.version, burn: false });
                      setHistory(null);
                    }}
                  >
                    {t('Restore this version')}
                  </button>
                )}
              </div>
              <pre className="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap text-slate-300">{v.body}</pre>
            </li>
          ))}
        </ul>
      </Modal>

      <Modal open={!!revealed} onClose={() => setRevealed(null)} title={revealed?.title || t('Secret note')}>
        <p className="mb-3 font-mono text-xs text-amber-300">{t('This note is now deleted. Copy it before closing.')}</p>
        <pre className="slot mb-4 max-h-80 overflow-auto rounded-md p-3 font-mono text-sm whitespace-pre-wrap text-white">{revealed?.body}</pre>
        <div className="flex justify-end">
          <button className="btn-primary" onClick={() => revealed && copy(revealed.body)}>
            <Copy size={15} /> {t('Copy')}
          </button>
        </div>
      </Modal>
    </div>
  );
}

