import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  Language,
  TranslationKey,
  getLocale,
  getStoredLanguage,
  setStoredLanguage,
  translate,
  translateCategory
} from './translations';

interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  locale: string;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  tCat: (category?: string | null) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => getStoredLanguage());

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    setStoredLanguage(lang);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState(prev => {
      const next: Language = prev === 'en' ? 'es' : 'en';
      setStoredLanguage(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = language;
    const titleText = translate(language, 'doc_title');
    const descText = translate(language, 'doc_description');
    document.title = titleText;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', descText);
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', titleText);
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', descText);
  }, [language]);

  const locale = useMemo(() => getLocale(language), [language]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(language, key, params),
    [language]
  );

  const tCat = useCallback(
    (category?: string | null) => translateCategory(category, language),
    [language]
  );

  const value = useMemo(
    () => ({ language, setLanguage, toggleLanguage, locale, t, tCat }),
    [language, setLanguage, toggleLanguage, locale, t, tCat]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useTranslation(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    const lang = getStoredLanguage();
    return {
      language: lang,
      setLanguage: setStoredLanguage,
      toggleLanguage: () => setStoredLanguage(lang === 'en' ? 'es' : 'en'),
      locale: getLocale(lang),
      t: (key, params) => translate(lang, key, params),
      tCat: cat => translateCategory(cat, lang)
    };
  }
  return ctx;
}
