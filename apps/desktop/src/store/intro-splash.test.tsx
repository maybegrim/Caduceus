import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  window.localStorage.clear()
  vi.resetModules()
})

describe('intro-splash store', () => {
  it('defaults to true even when legacy hermes.desktop.intro-splash.v1 is false', async () => {
    window.localStorage.setItem('hermes.desktop.intro-splash.v1', 'false')
    vi.resetModules()

    const { $introSplash, setIntroSplash } = await import('./intro-splash')

    expect($introSplash.get()).toBe(true)

    setIntroSplash(false)
    expect($introSplash.get()).toBe(false)
    expect(window.localStorage.getItem('caduceus.intro-splash.v2')).toBe('false')
    expect(window.localStorage.getItem('hermes.desktop.intro-splash.v1')).toBe('false')
  })
})
