import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { en } from './en'
import { sv } from './sv'

export type Lang = 'en' | 'sv'
export type MessageKey = keyof typeof en
type Vars = Record<string, string | number>

const messages: Record<Lang, Record<MessageKey, string>> = { en, sv }
const STORAGE_KEY = 'hourwise.lang'

export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  let text = messages[lang][key]
  for (const [name, value] of Object.entries(vars ?? {})) {
    text = text.split(`{${name}}`).join(String(value))
  }
  return text
}

export function detectLanguage(stored: string | null, browser: readonly string[]): Lang {
  if (stored === 'en' || stored === 'sv') return stored
  return browser.some((l) => l.toLowerCase().startsWith('sv')) ? 'sv' : 'en'
}

export function readStoredLanguage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function storeLanguage(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    // Storage blocked (private mode): the choice simply isn't remembered.
  }
}

const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({
  lang: 'en',
  setLang: () => {},
})

export function LanguageProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial)
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    storeLanguage(l)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useI18n() {
  const { lang, setLang } = useContext(LangContext)
  const t = useCallback((key: MessageKey, vars?: Vars) => translate(lang, key, vars), [lang])
  return { lang, setLang, t }
}
