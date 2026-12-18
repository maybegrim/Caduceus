import { useStore } from '@nanostores/react'

import { AgentOrb } from '@/components/ui/agent-orb'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { $checkInDue } from '@/store/check-in'
import { $activeConnectionId } from '@/store/connections'
import { $focusedAgentOwner } from '@/store/focused-agent'
import {
  $activeGatewayProfile,
  $newChatProfile,
  $profiles,
  defaultAgentDisplayName,
  normalizeProfileKey,
  profileLabel
} from '@/store/profile'
import { $landingMoment } from '@/store/starter-ideas'

import type { ComposerTarget } from '../chat/composer/focus'

import { CheckIn } from './check-in'

interface LandingProps {
  /** The composer the greeting's check-in is sent through, as if typed there. */
  target: ComposerTarget
}

/**
 * What a newcomer's empty chat says above the composer ($landingMoment): "Welcome to Hermes Agent"
 * before a first task (18695:18388; "Welcome to Hermes Portal" where sign up is required), "Welcome
 * back." after one (C4, C5), "Good to see you again." after a month away (C8). The check-in takes its
 * place while it is due (C7). The app knows no one's name, so it is never "Welcome back, [name]"
 * (18732:32622).
 */
export function LandingGreeting({ target }: LandingProps) {
  const moment = useStore($landingMoment)
  const checkIn = useStore($checkInDue)
  const focusedOwner = useStore($focusedAgentOwner)
  const newChatProfile = useStore($newChatProfile)
  const activeProfile = useStore($activeGatewayProfile)
  const activeConnectionId = useStore($activeConnectionId)
  const profiles = useStore($profiles)
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)

  if (checkIn && moment && moment !== 'first') {
    return (
      <div className="discovery-landing-greeting">
        <CheckIn target={target} />
      </div>
    )
  }

  const profile = normalizeProfileKey(focusedOwner?.profile || newChatProfile || activeProfile || 'default')
  const connectionId = focusedOwner?.connectionId?.trim() || activeConnectionId || null
  const bot = hydrateRosterBot(
    {
      name: profile,
      connectionId: connectionId ?? undefined,
      targetProfile: profile,
      sourceScoped: Boolean(connectionId)
    },
    roster
  )
  const meta = botRosterMeta(bot, botMetaMap)
  const profileRow = profiles.find(p => normalizeProfileKey(p.name) === profile)
  const displayTitle =
    meta?.title?.trim() ||
    (profileRow?.bot_title ?? '').trim() ||
    (profileRow ? profileLabel(profileRow) : defaultAgentDisplayName(profile))
  const description = (meta?.description ?? bot.description ?? '').trim()
  const showDescription = Boolean(description) && description.toLowerCase() !== displayTitle.toLowerCase()

  return (
    <div
      className="discovery-landing-greeting mb-6 flex flex-col items-center gap-3 text-center"
      data-moment={moment ?? 'bot'}
      data-slot="caduceus-empty-bot-hero"
    >
      <AgentOrb connectionId={connectionId} interactive motion="always" profile={profile} size={84} />
      <div className="flex max-w-md flex-col items-center gap-1">
        <h1 className="m-0 text-[1.375rem] font-semibold leading-tight tracking-tight text-(--portal-text-primary)">
          {displayTitle}
        </h1>
        {showDescription && (
          <p className="m-0 text-sm leading-snug text-(--portal-text-tertiary)">{description}</p>
        )}
      </div>
    </div>
  )
}
