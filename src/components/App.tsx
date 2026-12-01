'use client';
import { Globe } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { call, installErrorReporting } from '@/client/api';
import { deriveKey, exportKey, importKey } from '@/client/e2e';
import { I18nProvider, LANGS, useI18n, type Lang } from '@/client/i18n';
import { registerServiceWorker, takeSharedItems, type SharedItems } from '@/client/pwa';
import { clearSession, forgetRecent, loadSession, saveSession, visitorId, type StoredSession } from '@/client/store';
import type { EnterPayload } from '@/client/types';
import Home from './Home';
import Room from './Room';
import { ChestLogo, UiProvider, useUi } from './ui';

export interface EnterExtras {
  code?: string;
  key?: string;
  title?: string;
}

export default function App() {
  return (
    <I18nProvider>
      <UiProvider>
        <Shell />
      </UiProvider>
    </I18nProvider>
  );
}

function Shell() {
  const { t, lang, setLang } = useI18n();
  const { toast, prompt } = useUi();
  const [session, setSession] = useState<StoredSession | null>(null);
  const [ready, setReady] = useState(false);
  const [shared, setShared] = useState<SharedItems | null>(null);

  useEffect(() => {
    installErrorReporting();
    registerServiceWorker();
    const s = loadSession();
    setSession(s);
    setReady(true);
    call('/api/telemetry/visit', {
      token: null,
      body: { path: location.pathname },
      headers: { 'x-ec-visitor': visitorId(s?.publicMode), ...(document.referrer ? { 'x-ec-referrer': document.referrer } : {}) },
    }).catch(() => {});

    const params = new URLSearchParams(location.search);
    if (params.get('shared') === '1') takeSharedItems().then((items) => (items.files.length || items.text) && setShared(items));
    if (params.get('shared') === 'missed') toast(t('The app was still installing. Please share the file again.'), 'error');
    if (params.has('shared')) history.replaceState(null, '', '/');
  }, [t, toast]);

  useEffect(() => {
    const onEnded = (e: Event) => {
      const ended = loadSession();
      if (ended) forgetRecent(ended.roomId);
      clearSession();
      setSession(null);
      const msg = (e as CustomEvent).detail;
      if (msg) toast(String(msg), 'error');
    };
    window.addEventListener('ec:session-ended', onEnded);
    return () => window.removeEventListener('ec:session-ended', onEnded);
  }, [toast]);

  /** Stores a new device session, deriving the encryption key for encrypted chests. */
  const enter = useCallback(
    async (p: EnterPayload, extras: EnterExtras = {}) => {
      let key = extras.key;
      if (p.encrypted && !key) {
        let code = extras.code;
        if (!code)
          code =
            (await prompt({
              title: t('Encrypted chest'),
              body: t('Enter the chest code to unlock its contents on this device.'),
              confirm: t('Unlock'),
              placeholder: t('Chest code'),
            })) ?? undefined;
        if (!code || !p.kdfSalt) return toast(t('The code is needed to read an encrypted chest.'), 'error');
        key = await exportKey(await deriveKey(code, p.kdfSalt));
      }
      if (key) await importKey(key); // validates the key format early
      const s: StoredSession = { ...p, key, code: extras.code, title: extras.title, openedAt: Date.now() };
      saveSession(s);
      setSession(s);
    },
    [prompt, t, toast],
  );

  const leave = useCallback(() => {
    clearSession();
    setSession(null);
  }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-obsidian/70 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <a href="/" className="flex items-center gap-2.5" aria-label="EnderChest home">
            <ChestLogo />
            <span className="font-pixel text-base text-white sm:text-lg">EnderChest</span>
          </a>
          <label className="flex items-center gap-1.5 text-slate-400">
            <Globe size={14} aria-hidden />
            <span className="sr-only">{t('Language')}</span>
            <select
              className="cursor-pointer rounded bg-transparent font-mono text-xs text-slate-300 focus:outline-none"
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
            >
              {LANGS.map((l) => (
                <option key={l.id} value={l.id} className="bg-slate-900">
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-10">
        {!ready ? null : session ? (
          <Room key={session.token} session={session} onLeave={leave} shared={shared} onSharedHandled={() => setShared(null)} />
        ) : (
          <Home onEnter={enter} shared={shared} />
        )}
      </main>

      <footer className="border-t border-white/5 py-5 text-center font-mono text-[11px] text-slate-500">
        <span>EnderChest · {t('Move files between devices with a code')}</span>
        <span className="mx-2">·</span>
        <a href="/privacy" className="underline-offset-2 hover:text-slate-300 hover:underline">
          {t('Privacy')}
        </a>
      </footer>
    </div>
  );
}
