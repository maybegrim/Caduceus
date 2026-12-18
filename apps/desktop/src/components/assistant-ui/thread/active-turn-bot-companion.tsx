import { useStore } from '@nanostores/react'
import { memo, useEffect, useMemo, useState } from 'react'

import { useSessionView } from '@/app/chat/session-view'
import { AgentOrb } from '@/components/ui/agent-orb'
import { $caduceusTurnCompanion, CADUCEUS_TURN_COMPANION_PX } from '@/store/caduceus-turn-companion'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { $activeGatewayProfile, normalizeProfileKey } from '@/store/profile'
import { $sessions, sessionMatchesStoredId } from '@/store/session'
import { $sessionTiles } from '@/store/session-states'

const EXIT_DURATION_MS = 340

function resolveThreadBotOwner(
  storedId: string | null,
  focusedOwner: { connectionId?: string | null; profile?: string | null } | null,
  fallbackProfile: string
): { connectionId: string | null; profile: string } {
  if (storedId) {
    const tile = $sessionTiles.get().find(item => item.storedSessionId === storedId)

    if (tile) {
      const tileProfile = tile.ownerRoute?.targetProfile || tile.ownerRoute?.profile || tile.ownerProfile

      if (tileProfile) {
        return {
          connectionId: tile.ownerRoute?.connectionId?.trim() || null,
          profile: normalizeProfileKey(tileProfile)
        }
      }
    }

    const row = $sessions.get().find(item => sessionMatchesStoredId(item, storedId))

    if (row?.profile) {
      return {
        connectionId: row.connection_id?.trim() || null,
        profile: normalizeProfileKey(row.profile)
      }
    }
  }

  return {
    connectionId: focusedOwner?.connectionId?.trim() || null,
    profile: normalizeProfileKey(focusedOwner?.profile || fallbackProfile || 'default')
  }
}

export const ActiveTurnBotCompanion = memo(function ActiveTurnBotCompanion({ active }: { active: boolean }) {
  const prefs = useStore($caduceusTurnCompanion)
  const view = useSessionView()
  const transcriptStoredId = useStore(view.$transcriptStoredId)
  const storedId = useStore(view.$storedId)
  const focusedOwner = useStore($focusedAgentOwner)
  const fallbackProfile = useStore($activeGatewayProfile)

  const effectiveActive = active && prefs.enabled
  const [mounted, setMounted] = useState(effectiveActive)
  const [exiting, setExiting] = useState(false)

  useEffect(() => {
    if (effectiveActive) {
      setMounted(true)
      setExiting(false)

      return
    }

    if (!mounted) {
      return
    }

    setExiting(true)
    const timer = window.setTimeout(() => {
      setMounted(false)
      setExiting(false)
    }, EXIT_DURATION_MS)

    return () => window.clearTimeout(timer)
  }, [effectiveActive, mounted])

  const owner = useMemo(
    () => resolveThreadBotOwner(transcriptStoredId || storedId, focusedOwner, fallbackProfile),
    [fallbackProfile, focusedOwner, storedId, transcriptStoredId]
  )

  if (!mounted || !prefs.enabled) {
    return null
  }

  return (
    <div
      aria-hidden="true"
      className="caduceus-turn-bot-companion pointer-events-none select-none"
      data-float={prefs.floatMotion ? 'true' : 'false'}
      data-slot="caduceus-turn-bot-companion"
      data-state={exiting ? 'exiting' : 'active'}
    >
      <div className="caduceus-turn-bot-companion-bob">
        <AgentOrb
          connectionId={owner.connectionId}
          interactive={false}
          motion="always"
          profile={owner.profile}
          size={CADUCEUS_TURN_COMPANION_PX[prefs.size]}
        />
      </div>
    </div>
  )
})
