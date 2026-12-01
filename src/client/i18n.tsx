'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { BN } from './bn';
import { pref } from './store';

export type Lang = 'en' | 'bn';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'bn', label: 'বাংলা' },
];

const DICTS: Record<Lang, Record<string, string>> = { en: {}, bn: BN };

type T = (text: string, vars?: Record<string, string | number>) => string;
const I18n = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({
  lang: 'en',
  setLang: () => {},
  t: (s) => s,
});

/** English strings are the keys; a missing translation falls back to English. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');

  useEffect(() => {
    const saved = pref.get('lang') as Lang;
    const initial = saved || (navigator.language.startsWith('bn') ? 'bn' : 'en');
    setLangState(initial);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    pref.set('lang', l);
    setLangState(l);
  }, []);

  const t = useCallback<T>(
    (text, vars) => {
      let out = DICTS[lang][text] ?? text;
      if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
      return out;
    },
    [lang],
  );

  return <I18n.Provider value={{ lang, setLang, t }}>{children}</I18n.Provider>;
}

export const useI18n = () => useContext(I18n);
