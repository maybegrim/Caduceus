import { en } from './en'
import type { BundledLocale, Translations } from './types'

export const BUNDLED_LOCALES = ['en', 'zh', 'zh-hant', 'ja', 'ar', 'ru', 'fr', 'de', 'es'] as const

const BUNDLED_LOCALE_SET: ReadonlySet<string> = new Set(BUNDLED_LOCALES)

const LOCALE_LOADERS: Record<Exclude<BundledLocale, 'en'>, () => Promise<Translations>> = {
  zh: () => import('./zh').then(m => m.zh),
  'zh-hant': () => import('./zh-hant').then(m => m.zhHant),
  ja: () => import('./ja').then(m => m.ja),
  ar: () => import('./ar').then(m => m.ar),
  ru: () => import('./ru').then(m => m.ru),
  fr: () => import('./fr').then(m => m.fr),
  de: () => import('./de').then(m => m.de),
  es: () => import('./es').then(m => m.es)
}

const loadedLocales: Partial<Record<BundledLocale, Translations>> = { en }
const pendingLoads = new Map<BundledLocale, Promise<Translations>>()
const loadedListeners = new Set<() => void>()

export function isBundledLocale(value: unknown): value is BundledLocale {
  return typeof value === 'string' && BUNDLED_LOCALE_SET.has(value)
}

export function getLoadedBundledLocale(locale: BundledLocale): Translations | undefined {
  return loadedLocales[locale]
}

export function subscribeBundledLocaleLoaded(listener: () => void): () => void {
  loadedListeners.add(listener)

  return () => {
    loadedListeners.delete(listener)
  }
}

export async function loadLocaleMessages(locale: string): Promise<Translations | null> {
  if (!isBundledLocale(locale)) {
    return null
  }

  const cached = loadedLocales[locale]

  if (cached) {
    return cached
  }

  const inflight = pendingLoads.get(locale)

  if (inflight) {
    return inflight
  }

  if (locale === 'en') {
    return en
  }

  const promise = LOCALE_LOADERS[locale]()
    .then(messages => {
      loadedLocales[locale] = messages
      pendingLoads.delete(locale)
      for (const listener of loadedListeners) {
        listener()
      }

      return messages
    })
    .catch(() => {
      pendingLoads.delete(locale)

      return en
    })

  pendingLoads.set(locale, promise)

  return promise
}

export const TRANSLATIONS: Record<BundledLocale, Translations> = new Proxy(
  { en } as Record<BundledLocale, Translations>,
  {
    get(_target, prop) {
      if (typeof prop === 'string' && isBundledLocale(prop)) {
        return loadedLocales[prop] ?? en
      }

      return undefined
    },
    has(_target, prop) {
      return typeof prop === 'string' && isBundledLocale(prop)
    },
    ownKeys() {
      return [...BUNDLED_LOCALES]
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === 'string' && isBundledLocale(prop)) {
        return { configurable: true, enumerable: true, value: loadedLocales[prop] ?? en }
      }

      return undefined
    }
  }
)
