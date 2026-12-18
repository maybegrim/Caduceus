import '@winkfold/avatars/styles.css'
import './winkfold-avatar.css'

import { useStore } from '@nanostores/react'
import { Avatar, type AvatarMotion, type ProfileReaction } from '@winkfold/avatars'
import type { CSSProperties } from 'react'

import { cn } from '@/lib/utils'
import {
  resolveWinkfoldSpec,
  toWinkfoldAvatarShape,
  type WinkfoldPaletteName,
  type WinkfoldUiShape
} from '@/lib/winkfold-spec'
import { $caduceusAvatarPrefs } from '@/store/caduceus-avatar-prefs'
import { $portalAgentAvatars, $portalAgentPhotos, portalAgentAvatarKey } from '@/store/portal-agent-avatar'
import { $profileColors, normalizeProfileKey } from '@/store/profile'
import { $profileDotStateByScope, profileDotSummaryFor } from '@/store/profile-dot-state'
import { sessionNeedsInput } from '@/store/session-card-wait'
import { $sessionStates, runtimeSessionOwner } from '@/store/session-states'

export type WinkfoldBotActivity =
  | 'delegating'
  | 'error'
  | 'idle'
  | 'needs-input'
  | 'stalled'
  | 'think'
  | 'thinking'
  | 'unread'
  | 'work'
  | 'working'

export type CanonicalBotActivity =
  | 'delegating'
  | 'error'
  | 'idle'
  | 'needs-input'
  | 'thinking'
  | 'unread'
  | 'working'

export interface WinkfoldAvatarProps {
  profile?: null | string
  name?: null | string
  connectionId?: null | string
  shape?: null | string
  color?: null | string
  palette?: WinkfoldPaletteName | null
  image?: null | string
  index?: number
  inverted?: boolean
  size?: number
  status?: WinkfoldBotActivity | null
  mood?: WinkfoldBotActivity | null
  motion?: AvatarMotion
  interactive?: boolean
  reaction?: ProfileReaction | null
  showActivityDots?: boolean
  omitFaceAttribute?: boolean
  className?: string
  style?: CSSProperties
}

function isBackfilledFacePng(dataUrl: null | string | undefined): boolean {
  if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) {
    return false
  }

  try {
    const bin = atob(dataUrl.slice('data:image/png;base64,'.length).slice(0, 48))

    if (bin.length < 24) {
      return false
    }

    const width =
      (bin.charCodeAt(16) << 24) | (bin.charCodeAt(17) << 16) | (bin.charCodeAt(18) << 8) | bin.charCodeAt(19)
    const height =
      (bin.charCodeAt(20) << 24) | (bin.charCodeAt(21) << 16) | (bin.charCodeAt(22) << 8) | bin.charCodeAt(23)

    return width === 160 && height === 160
  } catch {
    return false
  }
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100
  const ln = Math.max(0, Math.min(100, l)) / 100
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let r = 0
  let g = 0
  let b = 0

  if (hp < 1) {
    r = c
    g = x
  } else if (hp < 2) {
    r = x
    g = c
  } else if (hp < 3) {
    g = c
    b = x
  } else if (hp < 4) {
    g = x
    b = c
  } else if (hp < 5) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }

  const m = ln - c / 2
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase()

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function toWinkfoldHex(color: null | string | undefined): string | null {
  if (typeof color !== 'string') {
    return null
  }

  const trimmed = color.trim()

  if (!trimmed) {
    return null
  }

  if (/^#[\da-f]{3}([\da-f]{3})?$/i.test(trimmed)) {
    return trimmed
  }

  const hslMatch = /^hsla?\(\s*(-?[\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%/i.exec(trimmed)

  if (hslMatch) {
    return hslToHex(Number(hslMatch[1]), Number(hslMatch[2]), Number(hslMatch[3]))
  }

  return null
}

function normalizeActivity(activity: WinkfoldBotActivity | null | undefined): CanonicalBotActivity {
  switch (activity) {
    case 'working':
    case 'work':
    case 'stalled':
      return 'working'
    case 'thinking':
    case 'think':
      return 'thinking'
    case 'delegating':
      return 'delegating'
    case 'needs-input':
      return 'needs-input'
    case 'unread':
      return 'unread'
    case 'error':
      return 'error'
    default:
      return 'idle'
  }
}

function isWorkingActivity(activity: CanonicalBotActivity): boolean {
  return activity === 'working' || activity === 'thinking' || activity === 'delegating'
}

function activityBehavior(activity: CanonicalBotActivity): {
  motion: AvatarMotion
  reaction: ProfileReaction | null
} {
  switch (activity) {
    case 'working':
    case 'delegating':
    case 'thinking':
      return { motion: 'always', reaction: 'curious' }
    case 'needs-input':
      return { motion: 'always', reaction: 'delight' }
    case 'unread':
      return { motion: 'hover', reaction: 'delight' }
    case 'error':
      return { motion: 'hover', reaction: 'sleepy' }
    default:
      return { motion: 'hover', reaction: null }
  }
}

function shapeRadius(shape: WinkfoldUiShape): string {
  if (shape === 'circle') {
    return '50%'
  }

  if (shape === 'square') {
    return '4px'
  }

  return '26%'
}

function normalizeConnection(connectionId: null | string | undefined): string {
  const trimmed = typeof connectionId === 'string' ? connectionId.trim() : ''

  return !trimmed || trimmed === 'local' ? 'local' : trimmed
}

function detectLiveSessionActivity(
  sessionStates: Readonly<Record<string, { busy?: boolean; awaitingResponse?: boolean } | undefined>>,
  targetKey: string,
  targetConnection: string
): 'needs-input' | 'working' | null {
  let working = false

  for (const [runtimeId, state] of Object.entries(sessionStates)) {
    if (!state) {
      continue
    }

    const needsInput = sessionNeedsInput(state as Parameters<typeof sessionNeedsInput>[0], runtimeId)

    if (!state.busy && !state.awaitingResponse && !needsInput) {
      continue
    }

    const owner = runtimeSessionOwner(runtimeId)

    if (!owner) {
      continue
    }

    const ownerProfile = normalizeProfileKey(typeof owner === 'string' ? owner : owner.profile).toLowerCase()
    const ownerConn = normalizeConnection(typeof owner === 'string' ? null : owner.connectionId)

    if (ownerProfile === targetKey && ownerConn === targetConnection) {
      if (needsInput) {
        return 'needs-input'
      }

      working = true
    }
  }

  return working ? 'working' : null
}

export function WinkfoldAvatar({
  className,
  color,
  connectionId,
  image,
  index,
  interactive = true,
  inverted,
  mood,
  motion,
  name,
  omitFaceAttribute = false,
  palette,
  profile,
  reaction,
  shape,
  showActivityDots = false,
  size = 36,
  status,
  style
}: WinkfoldAvatarProps) {
  const avatarPrefs = useStore($caduceusAvatarPrefs)
  const storedAvatars = useStore($portalAgentAvatars)
  const storedPhotos = useStore($portalAgentPhotos)
  const profileColors = useStore($profileColors)
  const dotStatesByScope = useStore($profileDotStateByScope)
  const sessionStates = useStore($sessionStates)

  const seedName = (profile ?? name ?? 'default').trim() || 'default'
  const faceName = (name ?? profile ?? 'default').trim() || 'default'
  const key = normalizeProfileKey(seedName).toLowerCase()
  const scopedKey = portalAgentAvatarKey(key, connectionId)
  const stored = storedAvatars[scopedKey]
  const storedPhoto = Object.hasOwn(storedPhotos, scopedKey) ? storedPhotos[scopedKey] : null

  const candidateImage = image !== undefined ? image : storedPhoto
  const usableImage = candidateImage && !isBackfilledFacePng(candidateImage) ? candidateImage : null

  const isLocal = !connectionId || connectionId.trim() === '' || connectionId.trim() === 'local'
  const explicitColor = typeof color === 'string' && color.trim() ? color.trim() : null
  const effectiveColor =
    explicitColor ??
    stored?.color ??
    (isLocal ? (profileColors[normalizeProfileKey(seedName)] ?? profileColors[key]) : null) ??
    null
  const propShape = typeof shape === 'string' ? shape.trim() : ''
  const storedShape = typeof stored?.shape === 'string' ? stored.shape.trim() : ''
  const effectiveShape = propShape.startsWith('winkfold:')
    ? propShape
    : storedShape.startsWith('winkfold:')
      ? storedShape
      : (shape ?? stored?.shape ?? null)
  const effectiveIndex = index !== undefined ? index : stored?.index
  const effectiveInverted = inverted !== undefined ? inverted : stored?.inverted

  const resolved = resolveWinkfoldSpec(key, effectiveShape, {
    color: effectiveColor,
    defaultPack: avatarPrefs.defaultPack,
    defaultPalette: avatarPrefs.defaultPalette,
    defaultShape: avatarPrefs.defaultShape,
    index: effectiveIndex,
    inverted: effectiveInverted,
    seedSalt: avatarPrefs.seedSalt
  })

  const dotSummary = profile
    ? (profileDotSummaryFor(dotStatesByScope, connectionId, profile) ??
      (isLocal ? profileDotSummaryFor(dotStatesByScope, null, key) : undefined))
    : undefined

  const liveSessionActivity =
    showActivityDots && profile
      ? detectLiveSessionActivity(sessionStates, key, normalizeConnection(connectionId))
      : null

  const rawActivity: WinkfoldBotActivity =
    status ??
    mood ??
    (liveSessionActivity === 'needs-input' || dotSummary?.state === 'needs-input'
      ? 'needs-input'
      : liveSessionActivity === 'working' || dotSummary?.state === 'working'
        ? 'working'
        : dotSummary?.state === 'unread'
          ? 'unread'
          : 'idle')

  const effectiveActivity = normalizeActivity(rawActivity)
  const working = isWorkingActivity(effectiveActivity)
  const behavior = activityBehavior(effectiveActivity)
  const finalMotion = motion ?? behavior.motion
  const finalReaction = reaction !== undefined ? reaction : behavior.reaction

  const effectivePalette = palette ?? resolved.palette
  const hexOverride = toWinkfoldHex(effectiveColor)
  const accentHex = hexOverride ?? toWinkfoldHex(resolved.accentColor) ?? resolved.item.defaultBg
  const colorsProp = hexOverride ? [hexOverride] : effectivePalette ? effectivePalette : [accentHex]

  const statusDots: Array<'error' | 'needs-input' | 'unread'> = []

  if (showActivityDots && !working) {
    if (dotSummary) {
      if (dotSummary.needsInputCount > 0) {
        statusDots.push('needs-input')
      }

      if (dotSummary.unreadCount > 0) {
        statusDots.push('unread')
      }
    } else if (effectiveActivity === 'needs-input') {
      statusDots.push('needs-input')
    } else if (effectiveActivity === 'unread') {
      statusDots.push('unread')
    } else if (effectiveActivity === 'error') {
      statusDots.push('error')
    }
  }

  const wrapperStyle: CSSProperties = {
    height: size,
    width: size,
    ['--hb-avatar-accent' as string]: accentHex,
    ...style
  }

  return (
    <span
      aria-hidden
      className={cn('hb-wf-avatar relative inline-flex shrink-0 select-none items-center justify-center', className)}
      data-activity={effectiveActivity}
      data-bot-activity={effectiveActivity}
      data-shape={resolved.shape}
      data-slot="winkfold-avatar"
      data-winkfold-id={resolved.avatarId}
      data-winkfold-pack={resolved.pack}
      data-winkfold-shape={resolved.shape}
      style={wrapperStyle}
    >
      {usableImage ? (
        <img
          alt=""
          className="hb-wf-avatar-frame portal-agent-orb-photo size-full object-cover"
          src={usableImage}
          style={{ borderRadius: shapeRadius(resolved.shape) }}
        />
      ) : (
        <span
          className="hb-wf-avatar-frame inline-flex size-full items-center justify-center overflow-hidden"
          style={{ borderRadius: shapeRadius(resolved.shape) }}
        >
          <Avatar
            avatar={resolved.avatarId}
            background={hexOverride ?? undefined}
            colors={colorsProp}
            data-bot-face={omitFaceAttribute ? undefined : faceName}
            interactive={interactive}
            motion={finalMotion}
            name={key}
            reaction={finalReaction}
            shape={toWinkfoldAvatarShape(resolved.shape)}
            size={size}
            variant={resolved.pack}
          />
        </span>
      )}
      {showActivityDots && working ? (
        <span className="hb-wf-wave-pill" data-slot="winkfold-wave-pill">
          <span className="hb-wf-wave-dot" />
          <span className="hb-wf-wave-dot" />
          <span className="hb-wf-wave-dot" />
        </span>
      ) : statusDots.length > 0 ? (
        <span className="hb-wf-status-pill" data-slot="winkfold-activity-dots">
          {statusDots.slice(0, 3).map((tone, idx) => (
            <span className="hb-wf-status-dot" data-tone={tone} key={`${tone}-${idx}`} />
          ))}
        </span>
      ) : null}
    </span>
  )
}
