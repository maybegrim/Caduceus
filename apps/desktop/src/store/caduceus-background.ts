import { atom } from 'nanostores'
import type { CSSProperties } from 'react'

import artworkAngelThumb from '@/assets/artwork-angel-thumb.avif'
import artworkAngelFull from '@/assets/artwork-angel.avif'
import artworkAscendThumb from '@/assets/artwork-ascend-thumb.avif'
import artworkAscendFull from '@/assets/artwork-ascend.avif'
import artworkCathedralThumb from '@/assets/artwork-cathedral-thumb.avif'
import artworkCathedralFull from '@/assets/artwork-cathedral.avif'
import artworkForestThumb from '@/assets/artwork-forest-thumb.avif'
import artworkForestFull from '@/assets/artwork-forest.avif'
import artworkKarbornThumb from '@/assets/artwork-karborn-thumb.avif'
import artworkKarbornFull from '@/assets/artwork-karborn.avif'
import artworkLatticeThumb from '@/assets/artwork-lattice-thumb.avif'
import artworkLatticeFull from '@/assets/artwork-lattice.avif'
import artworkSwordThumb from '@/assets/artwork-sword-thumb.avif'
import artworkSwordFull from '@/assets/artwork-sword.avif'
import artworkThroneThumb from '@/assets/artwork-throne-thumb.avif'
import artworkThroneFull from '@/assets/artwork-throne.avif'
import artworkWingGhostThumb from '@/assets/artwork-wing-ghost-thumb.avif'
import artworkWingGhostFull from '@/assets/artwork-wing-ghost.avif'
import artworkWingThumb from '@/assets/artwork-wing-thumb.avif'
import artworkWingFull from '@/assets/artwork-wing.avif'
import { resolveBotAccentColor } from '@/lib/winkfold-spec'
import { $botMeta } from '@/plugins/hermes-bots/data'
import { $focusedAgentOwner, $focusedAgentProfile } from '@/store/focused-agent'
import { $portalAgentAvatars } from '@/store/portal-agent-avatar'
import { $profileColors } from '@/store/profile'

export type CaduceusBgPreset = 'solid' | 'dots' | 'bot-glow' | 'mesh' | 'hermes-art' | 'custom'

export interface CaduceusHermesArtwork {
  readonly id: string
  readonly label: string
  readonly thumbUrl: string
  readonly fullUrl: string
}

export interface CaduceusBackgroundState {
  preset: CaduceusBgPreset
  artworkId: string | null
  customImage: string | null
  chatTransparency: number
  dim: number
  blur: number
}

export interface CaduceusBgPresetInfo {
  readonly id: CaduceusBgPreset
  readonly label: string
  readonly description: string
}

export const CADUCEUS_BACKGROUND_STORAGE_KEY = 'caduceus.chatBackground.v1'

export const CADUCEUS_HERMES_ARTWORKS: readonly CaduceusHermesArtwork[] = [
  { id: 'cathedral', label: 'Cathedral', thumbUrl: artworkCathedralThumb, fullUrl: artworkCathedralFull },
  { id: 'ascend', label: 'Ascend', thumbUrl: artworkAscendThumb, fullUrl: artworkAscendFull },
  { id: 'forest', label: 'Forest', thumbUrl: artworkForestThumb, fullUrl: artworkForestFull },
  { id: 'angel', label: 'Angel', thumbUrl: artworkAngelThumb, fullUrl: artworkAngelFull },
  { id: 'sword', label: 'Sword', thumbUrl: artworkSwordThumb, fullUrl: artworkSwordFull },
  { id: 'throne', label: 'Throne', thumbUrl: artworkThroneThumb, fullUrl: artworkThroneFull },
  { id: 'lattice', label: 'Lattice', thumbUrl: artworkLatticeThumb, fullUrl: artworkLatticeFull },
  { id: 'wing', label: 'Wing', thumbUrl: artworkWingThumb, fullUrl: artworkWingFull },
  { id: 'wing-ghost', label: 'Wing Ghost', thumbUrl: artworkWingGhostThumb, fullUrl: artworkWingGhostFull },
  { id: 'karborn', label: 'Karborn', thumbUrl: artworkKarbornThumb, fullUrl: artworkKarbornFull }
]

const ARTWORK_BY_ID = new Map(CADUCEUS_HERMES_ARTWORKS.map(item => [item.id, item]))

export const DEFAULT_CADUCEUS_BACKGROUND: CaduceusBackgroundState = {
  preset: 'solid',
  artworkId: 'cathedral',
  customImage: null,
  chatTransparency: 35,
  dim: 65,
  blur: 0
}

export const CADUCEUS_BG_PRESETS: readonly CaduceusBgPresetInfo[] = [
  { id: 'solid', label: 'Pure', description: 'Clean obsidian or daylight canvas' },
  { id: 'dots', label: 'Dot Grid', description: 'Subtle architectural dot matrix' },
  { id: 'bot-glow', label: 'Bot Glow', description: 'Soft ambient glow tinted by active bot' },
  { id: 'mesh', label: 'Atmosphere', description: 'Quiet multi-point ambient depth' },
  { id: 'hermes-art', label: 'Hermes Artworks', description: 'Built-in classic Hermes artwork gallery' },
  { id: 'custom', label: 'Custom Image', description: 'Upload your own wallpaper with transparency & blur' }
]

const VALID_PRESETS = new Set<CaduceusBgPreset>(['solid', 'dots', 'bot-glow', 'mesh', 'hermes-art', 'custom'])

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(num)) {
    return fallback
  }

  return Math.min(max, Math.max(min, Math.round(num)))
}

function normalizeArtworkId(value: unknown): string | null {
  if (typeof value === 'string' && ARTWORK_BY_ID.has(value)) {
    return value
  }

  return DEFAULT_CADUCEUS_BACKGROUND.artworkId
}

function normalizeState(raw: unknown): CaduceusBackgroundState {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CADUCEUS_BACKGROUND }
  }

  const record = raw as Partial<Record<keyof CaduceusBackgroundState, unknown>>
  const presetCandidate = typeof record.preset === 'string' ? (record.preset as CaduceusBgPreset) : 'solid'
  const preset: CaduceusBgPreset = VALID_PRESETS.has(presetCandidate) ? presetCandidate : 'solid'
  const artworkId = normalizeArtworkId(record.artworkId)
  const customImage =
    typeof record.customImage === 'string' && record.customImage.trim().length > 0 ? record.customImage.trim() : null
  const dim = clampNumber(record.dim, DEFAULT_CADUCEUS_BACKGROUND.dim, 0, 95)
  const chatTransparency =
    record.chatTransparency !== undefined
      ? clampNumber(record.chatTransparency, DEFAULT_CADUCEUS_BACKGROUND.chatTransparency, 0, 100)
      : clampNumber(100 - dim, DEFAULT_CADUCEUS_BACKGROUND.chatTransparency, 0, 100)

  return {
    preset: preset === 'custom' && !customImage ? 'solid' : preset,
    artworkId,
    customImage,
    chatTransparency,
    dim,
    blur: clampNumber(record.blur, DEFAULT_CADUCEUS_BACKGROUND.blur, 0, 24)
  }
}

function readPersistedBackground(): CaduceusBackgroundState {
  try {
    const stored = globalThis.localStorage?.getItem(CADUCEUS_BACKGROUND_STORAGE_KEY)

    if (!stored) {
      return { ...DEFAULT_CADUCEUS_BACKGROUND }
    }

    return normalizeState(JSON.parse(stored))
  } catch {
    return { ...DEFAULT_CADUCEUS_BACKGROUND }
  }
}

function persistBackground(state: CaduceusBackgroundState): void {
  try {
    globalThis.localStorage?.setItem(CADUCEUS_BACKGROUND_STORAGE_KEY, JSON.stringify(state))
  } catch {
    return
  }
}

export const $caduceusBackground = atom<CaduceusBackgroundState>(readPersistedBackground())

export function setCaduceusBackground(patch: Partial<CaduceusBackgroundState>): void {
  const current = $caduceusBackground.get()
  const syncedPatch: Partial<CaduceusBackgroundState> = { ...patch }

  if (patch.chatTransparency !== undefined && patch.dim === undefined) {
    syncedPatch.dim = Math.round(92 - (clampNumber(patch.chatTransparency, current.chatTransparency, 0, 100) / 100) * 80)
  } else if (patch.dim !== undefined && patch.chatTransparency === undefined) {
    syncedPatch.chatTransparency = clampNumber(100 - clampNumber(patch.dim, current.dim, 0, 95), current.chatTransparency, 0, 100)
  }

  const next = normalizeState({
    ...current,
    ...syncedPatch
  })

  $caduceusBackground.set(next)
  persistBackground(next)
}

export function resetCaduceusBackground(): void {
  const next = { ...DEFAULT_CADUCEUS_BACKGROUND }

  $caduceusBackground.set(next)
  persistBackground(next)
}

export function resolveCaduceusBackgroundImage(state: CaduceusBackgroundState): string | null {
  if (state.preset === 'hermes-art') {
    const picked = (state.artworkId ? ARTWORK_BY_ID.get(state.artworkId) : null) ?? CADUCEUS_HERMES_ARTWORKS[0]

    return picked?.fullUrl ?? null
  }

  if (state.preset === 'custom') {
    return state.customImage
  }

  return null
}

function cssImageValue(imageUrl: string | null): string {
  if (!imageUrl) {
    return 'none'
  }

  const escaped = imageUrl.replace(/["\\]/g, '\\$&')

  return `url("${escaped}")`
}

export function chatVeilPercent(chatTransparency: number): number {
  const clamped = clampNumber(chatTransparency, DEFAULT_CADUCEUS_BACKGROUND.chatTransparency, 0, 100)

  return Math.round(92 - (clamped / 100) * 80)
}

export function caduceusBackgroundStyle(
  state: CaduceusBackgroundState,
  botAccent?: string | null
): CSSProperties {
  const imageUrl = resolveCaduceusBackgroundImage(state)
  const veil = `${chatVeilPercent(state.chatTransparency)}%`
  const blur = `${clampNumber(state.blur, DEFAULT_CADUCEUS_BACKGROUND.blur, 0, 24)}px`
  const vars: Record<string, string> = {
    '--caduceus-bg-image': cssImageValue(imageUrl),
    '--caduceus-bg-dim': veil,
    '--caduceus-chat-veil': veil,
    '--caduceus-bg-blur': blur
  }

  if (botAccent && botAccent.trim()) {
    vars['--hb-bot-accent'] = botAccent.trim()
  }

  return vars as CSSProperties
}

function applyBackgroundToRoot(state: CaduceusBackgroundState): void {
  if (typeof document === 'undefined') {
    return
  }

  const root = document.documentElement
  const imageUrl = resolveCaduceusBackgroundImage(state)
  const veil = `${chatVeilPercent(state.chatTransparency)}%`
  const isImageBg = (state.preset === 'hermes-art' || state.preset === 'custom') && Boolean(imageUrl)

  root.setAttribute('data-caduceus-bg', state.preset)

  if (isImageBg && state.chatTransparency > 0) {
    root.setAttribute('data-caduceus-bg-translucent', 'true')
  } else {
    root.removeAttribute('data-caduceus-bg-translucent')
  }

  root.style.setProperty('--caduceus-bg-image', cssImageValue(imageUrl))
  root.style.setProperty('--caduceus-bg-dim', veil)
  root.style.setProperty('--caduceus-chat-veil', veil)
  root.style.setProperty('--caduceus-bg-blur', `${state.blur}px`)
}

function applyActiveBotAccentToRoot(): void {
  if (typeof document === 'undefined') {
    return
  }

  const owner = $focusedAgentOwner.get()
  const profile = $focusedAgentProfile.get()
  const meta = $botMeta.get()
  const key = (owner?.profile || profile || 'default').trim() || 'default'
  const scopedKey = owner?.connectionId ? `${owner.connectionId}::${key}` : ''
  const customColor = (scopedKey ? meta[scopedKey]?.color : undefined) || meta[key]?.color
  const accent = resolveBotAccentColor(key, owner?.connectionId, customColor)

  document.documentElement.style.setProperty('--hb-bot-accent', accent)
}

export function installCaduceusBackground(): () => void {
  applyBackgroundToRoot($caduceusBackground.get())
  applyActiveBotAccentToRoot()

  const unsubBg = $caduceusBackground.subscribe(applyBackgroundToRoot)
  const unsubOwner = $focusedAgentOwner.subscribe(applyActiveBotAccentToRoot)
  const unsubProfile = $focusedAgentProfile.subscribe(applyActiveBotAccentToRoot)
  const unsubMeta = $botMeta.subscribe(applyActiveBotAccentToRoot)
  const unsubAvatars = $portalAgentAvatars.subscribe(applyActiveBotAccentToRoot)
  const unsubColors = $profileColors.subscribe(applyActiveBotAccentToRoot)

  return () => {
    unsubBg()
    unsubOwner()
    unsubProfile()
    unsubMeta()
    unsubAvatars()
    unsubColors()
  }
}

const MAX_WALLPAPER_DIMENSION = 1920

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()

    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Could not read image file'))
      }
    }

    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image file'))
    reader.readAsDataURL(file)
  })
}

export async function normalizeBackgroundImageFile(file: File): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file)

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl
  }

  return new Promise(resolve => {
    const image = new Image()

    image.onload = () => {
      const width = image.naturalWidth || image.width
      const height = image.naturalHeight || image.height

      if (!width || !height) {
        resolve(dataUrl)

        return
      }

      const scale = Math.min(1, MAX_WALLPAPER_DIMENSION / Math.max(width, height))
      const targetWidth = Math.max(1, Math.round(width * scale))
      const targetHeight = Math.max(1, Math.round(height * scale))
      const canvas = document.createElement('canvas')

      canvas.width = targetWidth
      canvas.height = targetHeight

      const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null

      if (!ctx) {
        resolve(dataUrl)

        return
      }

      ctx.drawImage(image, 0, 0, targetWidth, targetHeight)

      try {
        const webp = canvas.toDataURL('image/webp', 0.84)

        if (webp.startsWith('data:image/webp')) {
          resolve(webp)

          return
        }
      } catch {
      }

      try {
        resolve(canvas.toDataURL('image/jpeg', 0.84))
      } catch {
        resolve(dataUrl)
      }
    }

    image.onerror = () => resolve(dataUrl)
    image.src = dataUrl
  })
}
