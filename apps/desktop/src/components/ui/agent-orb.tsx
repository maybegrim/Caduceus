import { useStore } from '@nanostores/react'
import type { AvatarMotion, ProfileReaction } from '@winkfold/avatars'
import type { CSSProperties } from 'react'

import { cn } from '@/lib/utils'
import {
  $portalAgentAvatars,
  $portalAgentPhotos,
  resolvePortalAgentAvatar
} from '@/store/portal-agent-avatar'
import { $profileColors } from '@/store/profile'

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

export function AgentOrb({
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
  const storedAvatars = useStore($portalAgentAvatars)
  useStore($portalAgentPhotos)
  const profileColors = useStore($profileColors)
  const resolved = resolvePortalAgentAvatar(
    profile,
    storedAvatars,
    profileColors,
    {
      ...(color !== undefined ? { color } : {}),
      ...(image !== undefined ? { image } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(inverted !== undefined ? { inverted } : {}),
      ...(shape !== undefined ? { shape } : {})
    },
    connectionId
  )

  const style: CSSProperties = size ? { height: size, width: size } : {}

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
}
