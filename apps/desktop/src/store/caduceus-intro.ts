import { atom } from 'nanostores'

export const CADUCEUS_INTRO_KEY = 'caduceus.introCompleted.v1'

function hasIntroQueryParam(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  try {
    const searchParams = new URLSearchParams(window.location.search)

    if (searchParams.get('intro') === '1') {
      return true
    }

    const hash = window.location.hash ?? ''
    const queryIndex = hash.indexOf('?')

    if (queryIndex !== -1) {
      return new URLSearchParams(hash.slice(queryIndex + 1)).get('intro') === '1'
    }

    return false
  } catch {
    return false
  }
}

function readCompleted(): boolean {
  if (typeof window === 'undefined') {
    return true
  }

  try {
    return window.localStorage.getItem(CADUCEUS_INTRO_KEY) === '1'
  } catch {
    return false
  }
}

const initialCompleted = readCompleted()

export const $caduceusIntroCompleted = atom<boolean>(initialCompleted)
export const $caduceusIntroOpen = atom<boolean>(!initialCompleted || hasIntroQueryParam())

export function openCaduceusIntro(): void {
  $caduceusIntroOpen.set(true)
}

export function completeCaduceusIntro(): void {
  try {
    window.localStorage.setItem(CADUCEUS_INTRO_KEY, '1')
  } catch {
  }

  $caduceusIntroCompleted.set(true)
  $caduceusIntroOpen.set(false)
}

export function dismissCaduceusIntro(): void {
  completeCaduceusIntro()
}
