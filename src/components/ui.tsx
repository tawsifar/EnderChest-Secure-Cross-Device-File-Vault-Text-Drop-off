'use client';
import { X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@/client/i18n';

export function formatBytes(n: number) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : n / 1024 ** i < 10 ? 1 : 0)} ${u[i]}`;
}

export function useTimeAgo() {
  const { t } = useI18n();
  return (iso: string | number) => {
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    const future = s < 0;
    const a = Math.abs(s);
    const [n, unit] =
      a < 45 ? [0, ''] : a < 3600 ? [Math.round(a / 60), 'm'] : a < 86400 ? [Math.round(a / 3600), 'h'] : [Math.round(a / 86400), 'd'];
    if (!unit) return future ? t('in a moment') : t('just now');
    return future ? t('in {n}{u}', { n, u: unit }) : t('{n}{u} ago', { n, u: unit });
  };
}

export function ChestLogo({ size = 28 }: { size?: number }) {
  return <img src="/chest.svg" width={size} height={size} alt="" style={{ imageRendering: 'pixelated' }} />;
}

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`} aria-hidden />;
}

export function Progress({ value, label }: { value: number; label?: string }) {
  return (
    <div className="slot h-2.5 w-full overflow-hidden rounded-sm" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full bg-gradient-to-r from-teal-600 to-teal-300 transition-[width] duration-200" style={{ width: `${Math.max(2, value * 100)}%` }} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`panel m-auto w-[calc(100%-2rem)] rounded-xl p-0 text-slate-200 backdrop:bg-black/75 backdrop:backdrop-blur-sm ${wide ? 'max-w-4xl' : 'max-w-md'}`}
    >
      {open && (
        <div className="animate-rise p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-pixel text-lg text-white">{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label={t('Close')}>
              <X size={16} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

// ---------- Toasts & dialogs ----------

type Toast = { id: number; text: string; kind: 'info' | 'error' | 'success' };
type Ask = { title: string; body?: string; confirm: string; danger?: boolean; input?: { placeholder?: string; value?: string; type?: string }; resolve: (v: string | boolean | null) => void };

const UiCtx = createContext<{
  toast: (text: string, kind?: Toast['kind']) => void;
  confirm: (o: { title: string; body?: string; confirm: string; danger?: boolean }) => Promise<boolean>;
  prompt: (o: { title: string; body?: string; confirm: string; placeholder?: string; value?: string; type?: string }) => Promise<string | null>;
} | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [value, setValue] = useState('');
  const { t } = useI18n();

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((ts) => [...ts.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);

  const confirm = useCallback(
    (o: { title: string; body?: string; confirm: string; danger?: boolean }) =>
      new Promise<boolean>((resolve) => setAsk({ ...o, resolve: (v) => resolve(v === true) })),
    [],
  );

  const prompt = useCallback(
    (o: { title: string; body?: string; confirm: string; placeholder?: string; value?: string; type?: string }) =>
      new Promise<string | null>((resolve) => {
        setValue(o.value ?? '');
        setAsk({ ...o, input: { placeholder: o.placeholder, value: o.value, type: o.type }, resolve: (v) => resolve(typeof v === 'string' ? v : null) });
      }),
    [],
  );

  const close = (v: string | boolean | null) => {
    ask?.resolve(v);
    setAsk(null);
  };

  return (
    <UiCtx.Provider value={{ toast, confirm, prompt }}>
      {children}
      <Modal open={!!ask} onClose={() => close(null)} title={ask?.title ?? ''}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            close(ask?.input ? value : true);
          }}
        >
          {ask?.body && <p className="mb-4 text-sm leading-relaxed text-slate-300">{ask.body}</p>}
          {ask?.input && (
            <input
              autoFocus
              className="field mb-4"
              type={ask.input.type ?? 'text'}
              placeholder={ask.input.placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => close(null)}>
              {t('Cancel')}
            </button>
            <button type="submit" className={ask?.danger ? 'btn-danger' : 'btn-primary'} autoFocus={!ask?.input}>
              {ask?.confirm}
            </button>
          </div>
        </form>
      </Modal>
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((x) => (
          <div
            key={x.id}
            className={`panel animate-rise pointer-events-auto max-w-md rounded-lg px-4 py-2.5 font-mono text-sm ${
              x.kind === 'error' ? 'text-red-200' : x.kind === 'success' ? 'text-teal-200' : 'text-slate-200'
            }`}
            role={x.kind === 'error' ? 'alert' : 'status'}
          >
            {x.text}
          </div>
        ))}
      </div>
    </UiCtx.Provider>
  );
}

export function useUi() {
  const ctx = useContext(UiCtx);
  if (!ctx) throw new Error('useUi outside UiProvider');
  return ctx;
}

export function Empty({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="text-slate-600">{icon}</div>
      <p className="font-mono text-sm text-slate-400">{title}</p>
      {hint && <p className="max-w-xs text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
