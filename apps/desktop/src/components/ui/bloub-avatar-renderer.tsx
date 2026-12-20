import { BloubBot, type StateId } from '@meowsora/bloub'
import type { PlushState } from '@meowsora/bloub/plush'
import type { AvatarMotion } from '@winkfold/avatars'
import { lazy, memo, Suspense } from 'react'

import {
  type BloubFamilyPack,
  findBloubShapeInfo,
  findPlushPreset,
  isBloubShape,
  parseBloubSlug
} from '@/lib/bloub-catalog'

const PlushBotLazy = lazy(() => import('./plush-bot-lazy'))

export type BloubActivityKind =
  | 'delegating'
  | 'error'
  | 'idle'
  | 'needs-input'
  | 'thinking'
  | 'unread'
  | 'working'

export interface BloubAvatarRendererProps {
  pack: BloubFamilyPack
  slug: string
  color?: string | null
  fallbackColor?: string | null
  size: number
  activity?: BloubActivityKind
  motion?: AvatarMotion
  interactive?: boolean
  frozen?: boolean
  faceAttribute?: string
  ariaLabel?: string
}

function linearChannel(value: number): number {
  const srgb = value / 255

  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

function hexLuminance(hex: string): number {
  const trimmed = hex.trim()
  const full = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(trimmed)

  if (full) {
    const r = Number.parseInt(full[1]!, 16)
    const g = Number.parseInt(full[2]!, 16)
    const b = Number.parseInt(full[3]!, 16)

    return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b)
  }

  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(trimmed)

  if (short) {
    const r = Number.parseInt(`${short[1]}${short[1]}`, 16)
    const g = Number.parseInt(`${short[2]}${short[2]}`, 16)
    const b = Number.parseInt(`${short[3]}${short[3]}`, 16)

    return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b)
  }

  return 0
}

function mapFlatState(activity: BloubActivityKind): StateId {
  switch (activity) {
    case 'working':
    case 'thinking':
    case 'delegating':
      return 'thinking'
    case 'needs-input':
      return 'wide'
    case 'unread':
      return 'notify'
    case 'error':
      return 'alert'
    default:
      return 'idle'
  }
}

function mapPlushState(activity: BloubActivityKind): PlushState {
  switch (activity) {
    case 'working':
    case 'thinking':
    case 'delegating':
      return 'thinking'
    case 'needs-input':
      return 'wide'
    case 'unread':
      return 'notify'
    case 'error':
      return 'failed'
    default:
      return 'idle'
  }
}

function normalizeHexMatch(hex: string | null | undefined): string | null {
  if (typeof hex !== 'string') {
    return null
  }

  const trimmed = hex.trim()

  if (/^#[\da-f]{6}$/i.test(trimmed)) {
    return trimmed.toUpperCase()
  }

  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(trimmed)

  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase()
  }

  return null
}

export const BloubAvatarRenderer = memo(function BloubAvatarRenderer({
  activity = 'idle',
  ariaLabel,
  color,
  faceAttribute,
  fallbackColor,
  frozen = false,
  interactive = true,
  motion = 'hover',
  pack,
  size,
  slug
}: BloubAvatarRendererProps) {
  const { baseSlug, expression } = parseBloubSlug(slug)
  const explicitHex = normalizeHexMatch(color)

  if (pack === 'bloub') {
    const shapeId = isBloubShape(baseSlug) ? baseSlug : 'circle'
    const shapeInfo = findBloubShapeInfo(shapeId)
    const bodyColor = explicitHex ?? normalizeHexMatch(fallbackColor) ?? shapeInfo?.defaultColor ?? '#8B5CF6'
    const paper = hexLuminance(bodyColor) > 0.72 ? '#141418' : '#F9F9F9'
    const state = frozen ? 'idle' : mapFlatState(activity)
    const playing = !frozen && activity === 'idle' && motion === 'always'

    return (
      <span className="inline-flex size-full items-center justify-center" data-bot-face={faceAttribute}>
        <BloubBot
          ariaLabel={ariaLabel ?? shapeInfo?.label ?? shapeId}
          color={bodyColor}
          expression={expression ?? 'neutral'}
          follow={frozen ? false : interactive}
          frozenAt={frozen ? 1 : undefined}
          paper={paper}
          playing={playing}
          shape={shapeId}
          size={size}
          state={state}
        />
      </span>
    )
  }

  const preset = findPlushPreset(baseSlug)
  const plushState = frozen ? 'idle' : mapPlushState(activity)
  const transition = frozen ? 'cut' : 'flip'

  if (preset) {
    const usePresetArtwork = !explicitHex || explicitHex === preset.color.toUpperCase()
    const placeholderColor = explicitHex ?? preset.color

    return (
      <span className="inline-flex size-full items-center justify-center" data-bot-face={faceAttribute}>
        <Suspense
          fallback={
            <span
              aria-hidden
              className="inline-block rounded-full"
              style={{ backgroundColor: placeholderColor, height: size, opacity: 0.28, width: size }}
            />
          }
        >
          {usePresetArtwork ? (
            <PlushBotLazy
              ariaLabel={ariaLabel ?? preset.label}
              character={preset.id}
              expression={expression ?? undefined}
              follow={frozen ? false : interactive}
              frozenAt={frozen ? 1 : undefined}
              size={size}
              state={plushState}
              transition={transition}
            />
          ) : (
            <PlushBotLazy
              ariaLabel={ariaLabel ?? preset.label}
              color={explicitHex}
              expression={expression ?? 'neutral'}
              follow={frozen ? false : interactive}
              frozenAt={frozen ? 1 : undefined}
              shape={preset.shape}
              size={size}
              state={plushState}
              transition={transition}
            />
          )}
        </Suspense>
      </span>
    )
  }

  const rawShape = baseSlug.startsWith('shape-') ? baseSlug.slice('shape-'.length) : baseSlug
  const shapeId = isBloubShape(rawShape) ? rawShape : 'circle'
  const shapeInfo = findBloubShapeInfo(shapeId)
  const tintColor = explicitHex ?? normalizeHexMatch(fallbackColor) ?? shapeInfo?.defaultColor ?? '#8B5CF6'

  return (
    <span className="inline-flex size-full items-center justify-center" data-bot-face={faceAttribute}>
      <Suspense
        fallback={
          <span
            aria-hidden
            className="inline-block rounded-full"
            style={{ backgroundColor: tintColor, height: size, opacity: 0.28, width: size }}
          />
        }
      >
        <PlushBotLazy
          ariaLabel={ariaLabel ?? (shapeInfo ? `Plush ${shapeInfo.label}` : shapeId)}
          color={tintColor}
          expression={expression ?? 'neutral'}
          follow={frozen ? false : interactive}
          frozenAt={frozen ? 1 : undefined}
          shape={shapeId}
          size={size}
          state={plushState}
          transition={transition}
        />
      </Suspense>
    </span>
  )
})
