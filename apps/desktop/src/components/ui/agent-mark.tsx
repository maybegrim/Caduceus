import type { ReactNode } from 'react'

import { AgentOrb } from './agent-orb'
import type { WinkfoldBotActivity } from './winkfold-avatar'

interface AgentMarkProps {
  fallback: ReactNode
  profile: string
  size?: number
  color?: null | string
  image?: null | string
  shape?: null | string
  connectionId?: null | string
  mood?: WinkfoldBotActivity | null
  status?: WinkfoldBotActivity | null
  showActivityDots?: boolean
  tileAttributes?: Record<`data-${string}`, string>
}

export function AgentMark({
  color,
  connectionId,
  image,
  mood,
  profile,
  shape,
  showActivityDots,
  size,
  status,
  tileAttributes
}: AgentMarkProps) {
  const hasFaceAttr = Boolean(tileAttributes && 'data-bot-face' in tileAttributes)

  const orb = (
    <AgentOrb
      color={color}
      connectionId={connectionId}
      image={image}
      mood={mood}
      omitFaceAttribute={hasFaceAttr}
      profile={profile}
      shape={shape}
      showActivityDots={showActivityDots}
      size={size}
      status={status}
    />
  )

  return tileAttributes ? (
    <span {...tileAttributes} style={{ display: 'contents' }}>
      {orb}
    </span>
  ) : (
    orb
  )
}
