import type { AvatarMotion, ProfileReaction } from '@winkfold/avatars'
import { type CSSProperties, memo, useMemo } from 'react'

import { useStoreSelector } from '@/lib/use-session-slice'
import { cn } from '@/lib/utils'
import {
  $portalAgentAvatars,
  $portalAgentPhotos,
  portalAgentAvatarKey,
  resolvePortalAgentAvatar
} from '@/store/portal-agent-avatar'
import { $profileColors, normalizeProfileKey } from '@/store/profile'

import { WinkfoldAvatar, type WinkfoldBotActivity } from './winkfold-avatar'

export interface AgentOrbProps {
  profile?: null | string
  color?: null | string
  index?: number
  inverted?: boolean
  shape?: null | string
  image?: null | string
  connectionId?: null | string
  size?: number
  status?: WinkfoldBotActivity | null
  mood?: WinkfoldBotActivity | null
  motion?: AvatarMotion
  interactive?: boolean
  reaction?: ProfileReaction | null
  showActivityDots?: boolean
  omitFaceAttribute?: boolean
  className?: string
}

export const AgentOrb = memo(function AgentOrb({
  className,
  color,
  connectionId,
  image,
  index,
  interactive,
  inverted,
  mood,
  motion,
  omitFaceAttribute,
  profile,
  reaction,
  shape,
  showActivityDots,
  size,
  status
}: AgentOrbProps) {
  const normalizedProfile = normalizeProfileKey(profile)
  const scopedKey = portalAgentAvatarKey(normalizedProfile, connectionId)
  const storedEntry = useStoreSelector($portalAgentAvatars, avatars => avatars[scopedKey])
  const storedPhoto = useStoreSelector($portalAgentPhotos, photos =>
    Object.hasOwn(photos, scopedKey) ? photos[scopedKey] : undefined
  )
  const profileColor = useStoreSelector($profileColors, colors => colors[normalizedProfile])

  const resolved = useMemo(
    () =>
      resolvePortalAgentAvatar(
        profile,
        storedEntry ? { [scopedKey]: storedEntry } : {},
        profileColor ? { [normalizedProfile]: profileColor } : {},
        {
          ...(color !== undefined ? { color } : {}),
          ...(image !== undefined ? { image } : storedPhoto !== undefined ? { image: storedPhoto } : {}),
          ...(index !== undefined ? { index } : {}),
          ...(inverted !== undefined ? { inverted } : {}),
          ...(shape !== undefined ? { shape } : {})
        },
        connectionId
      ),
    [color, connectionId, image, index, inverted, normalizedProfile, profile, profileColor, scopedKey, shape, storedEntry, storedPhoto]
  )

  const style = useMemo<CSSProperties>(() => (size ? { height: size, width: size } : {}), [size])

  return (
    <span
      aria-hidden
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      data-avatar-index={resolved.image ? undefined : resolved.index}
      data-inverted={resolved.inverted && !resolved.image ? 'true' : undefined}
      data-mask={resolved.mask.id}
      data-slot="agent-orb"
      style={style}
    >
      <WinkfoldAvatar
        className="size-full"
        color={color}
        connectionId={connectionId}
        image={resolved.image}
        index={index !== undefined ? resolved.index : undefined}
        interactive={interactive}
        inverted={inverted !== undefined ? resolved.inverted : undefined}
        mood={mood}
        motion={motion}
        omitFaceAttribute={omitFaceAttribute}
        profile={profile}
        reaction={reaction}
        shape={resolved.shape}
        showActivityDots={showActivityDots}
        size={size ?? 32}
        status={status}
      />
    </span>
  )
})
