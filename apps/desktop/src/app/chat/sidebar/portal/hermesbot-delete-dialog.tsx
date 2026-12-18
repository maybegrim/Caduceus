import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { type JSX, useState } from 'react'
import { useNavigate } from 'react-router'

import { deleteSession } from '@/api/sessions'
import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { agentKey, type SimplifiedAgent } from '@/app/chat/sidebar/use-simplified-agents'
import { AgentOrb } from '@/components/ui/agent-orb'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { SessionInfo } from '@/hermes'
import { Loader2, Trash2 } from '@/lib/icons'
import { deleteBot } from '@/plugins/hermes-bots/profile-ops'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { refreshFleetRoster } from '@/store/fleet-roster'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { unpinSession } from '@/store/layout'
import { notify, notifyError } from '@/store/notifications'
import { normalizeProfileKey, refreshProfiles } from '@/store/profile'
import { $sessions, sessionMatchesStoredId, sessionPinId } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { tombstoneRowIds, tombstoneSessions } from '@/store/session-removal'
import { sessionOwnerRouteFromRow, type SessionOwnerScope } from '@/store/session-request-router'
import { $sessionTiles, closeSessionTile, sessionTileDelegate } from '@/store/session-states'

export interface HermesBotDeleteRequest {
  mode: 'bot' | 'threads'
  agent: SimplifiedAgent
  bot: RosterRow
  sessions: SessionInfo[]
}

const PINNED_BOT_ORDER_STORAGE_KEY = 'caduceus.pinned-bot-order.v1'
const DELETE_BATCH_SIZE = 4

const $pendingDeleteRequest = atom<HermesBotDeleteRequest | null>(null)

function isProtectedDefaultBot(agent: SimplifiedAgent, bot: RosterRow): boolean {
  const agentProfile = normalizeProfileKey(agent.targetProfile || agent.profile)
  const botProfile = normalizeProfileKey(bot.targetProfile || bot.name)

  return agentProfile === 'default' || botProfile === 'default'
}

function removeKeyFromPersistedPinnedOrder(key: string): void {
  try {
    const raw = window.localStorage.getItem(PINNED_BOT_ORDER_STORAGE_KEY)

    if (!raw) {
      return
    }

    const parsed = JSON.parse(raw)

    if (!Array.isArray(parsed)) {
      return
    }

    const next = parsed.filter(item => typeof item === 'string' && item !== key)
    window.localStorage.setItem(PINNED_BOT_ORDER_STORAGE_KEY, JSON.stringify(next))
  } catch {
  }
}

function buildOwnerScope(
  session: SessionInfo,
  owner?: { connectionId?: string | null; profile?: string }
): SessionOwnerScope {
  const rowRoute = sessionOwnerRouteFromRow(session)

  if (rowRoute) {
    return rowRoute
  }

  const profile = normalizeProfileKey(owner?.profile || session.profile || 'default')
  const connectionId = owner?.connectionId?.trim() || null

  if (connectionId && connectionId !== 'local') {
    return { connectionId, profile, targetProfile: profile }
  }

  return profile
}

function removeDeletedSessionsFromStore(ids: ReadonlySet<string>): void {
  if (!ids.size) {
    return
  }

  const current = $sessions.get()
  const next = current.filter(row => !ids.has(row.id))

  if (next.length !== current.length) {
    $sessions.set(next)
  }
}

export function requestDeleteBot(req: Omit<HermesBotDeleteRequest, 'mode'>): void {
  if (isProtectedDefaultBot(req.agent, req.bot)) {
    notify({
      kind: 'warning',
      message: 'The default profile cannot be deleted.'
    })

    return
  }

  $pendingDeleteRequest.set({ ...req, mode: 'bot' })
}

export function requestDeleteBotThreads(req: Omit<HermesBotDeleteRequest, 'mode'>): void {
  if (req.sessions.length === 0) {
    return
  }

  $pendingDeleteRequest.set({ ...req, mode: 'threads' })
}

export async function deleteSingleThread(
  session: SessionInfo,
  owner?: { connectionId?: string | null; profile?: string }
): Promise<void> {
  const delegate = sessionTileDelegate()

  if (delegate) {
    try {
      await delegate.deleteSession(session.id)

      return
    } catch (error) {
      notifyError(error, 'Failed to delete thread.')

      return
    }
  }

  const scope = buildOwnerScope(session, owner)

  try {
    closeSessionTile(session.id)
    unpinSession(sessionPinId(session))
    tombstoneSessions(tombstoneRowIds(session), scope)
    await deleteSession(session.id, scope)
    removeDeletedSessionsFromStore(new Set([session.id]))
  } catch (error) {
    notifyError(error, 'Failed to delete thread.')
  }
}

async function deleteSessionsInBatches(
  sessions: SessionInfo[],
  owner: { connectionId?: string | null; profile?: string }
): Promise<{ deletedIds: Set<string>; failed: number }> {
  const deletedIds = new Set<string>()
  let failed = 0

  for (let i = 0; i < sessions.length; i += DELETE_BATCH_SIZE) {
    const batch = sessions.slice(i, i + DELETE_BATCH_SIZE)
    const results = await Promise.allSettled(
      batch.map(async row => {
        const scope = buildOwnerScope(row, owner)

        closeSessionTile(row.id)
        unpinSession(sessionPinId(row))
        tombstoneSessions(tombstoneRowIds(row), scope)
        await deleteSession(row.id, scope)

        return row.id
      })
    )

    for (const result of results) {
      if (result.status === 'fulfilled') {
        deletedIds.add(result.value)
      } else {
        failed += 1
      }
    }
  }

  removeDeletedSessionsFromStore(deletedIds)

  return { deletedIds, failed }
}

function closeBotTiles(agent: SimplifiedAgent, bot: RosterRow, sessions: SessionInfo[]): void {
  const profile = normalizeProfileKey(agent.targetProfile || agent.profile)
  const conn = agent.connectionId?.trim() || null
  const idsToClose = new Set<string>(sessions.map(row => row.id))

  if (bot.canonical_session?.id) {
    idsToClose.add(bot.canonical_session.id)
  }

  if (bot.canonical_session?.resolved_id) {
    idsToClose.add(bot.canonical_session.resolved_id)
  }

  for (const [storedId, tile] of Object.entries($sessionTiles.get())) {
    const tileProfile = normalizeProfileKey(tile.ownerRoute?.targetProfile || tile.ownerRoute?.profile || tile.ownerProfile)
    const tileConn = tile.ownerRoute?.connectionId?.trim() || null
    const sameProfile = tileProfile === profile
    const sameConn = !conn || conn === 'local' || !tileConn || tileConn === conn

    if (idsToClose.has(storedId) || (sameProfile && sameConn)) {
      closeSessionTile(storedId)
    }
  }
}

export function HermesBotDeleteDialog(): JSX.Element | null {
  const request = useStore($pendingDeleteRequest)
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  if (!request) {
    return null
  }

  const { agent, bot, mode, sessions } = request
  const profile = normalizeProfileKey(agent.targetProfile || agent.profile)
  const botName = agent.label.trim() || bot.name || profile
  const count = sessions.length
  const threadWord = count === 1 ? 'thread' : 'threads'
  const conversationWord = count === 1 ? 'conversation' : 'conversations'

  const handleClose = () => {
    if (!busy) {
      $pendingDeleteRequest.set(null)
    }
  }

  const handleConfirm = async () => {
    if (busy) {
      return
    }

    if (mode === 'bot' && isProtectedDefaultBot(agent, bot)) {
      $pendingDeleteRequest.set(null)

      return
    }

    setBusy(true)

    try {
      if (mode === 'threads') {
        const focusedId = $focusedStoredSessionId.get()
        const focusedWasDeleted = Boolean(focusedId && sessions.some(row => sessionMatchesStoredId(row, focusedId)))
        const { deletedIds, failed } = await deleteSessionsInBatches(sessions, {
          connectionId: agent.connectionId,
          profile
        })

        if (focusedWasDeleted) {
          startSimplifiedAgentSession({
            connectionId: agent.connectionId,
            profile,
            targetProfile: profile
          })
          void navigate('/', { replace: true })
        }

        if (deletedIds.size > 0) {
          const n = deletedIds.size

          notify({
            kind: failed > 0 ? 'warning' : 'success',
            message:
              failed > 0
                ? `Deleted ${n} ${n === 1 ? 'thread' : 'threads'} for ${botName} (${failed} failed).`
                : `Deleted ${n} ${n === 1 ? 'thread' : 'threads'} for ${botName}.`
          })
        } else if (failed > 0) {
          notify({
            kind: 'error',
            message: `Failed to delete threads for ${botName}.`
          })
        }

        $pendingDeleteRequest.set(null)

        return
      }

      const focusedOwner = $focusedAgentOwner.get()
      const focusedProfile = normalizeProfileKey(focusedOwner?.profile)

      closeBotTiles(agent, bot, sessions)

      if (focusedProfile === profile) {
        startSimplifiedAgentSession({
          connectionId: null,
          profile: 'default',
          targetProfile: 'default'
        })
        void navigate('/', { replace: true })
      }

      if (sessions.length > 0) {
        await deleteSessionsInBatches(sessions, {
          connectionId: agent.connectionId,
          profile
        })
      }

      await deleteBot(bot)
      removeKeyFromPersistedPinnedOrder(agentKey(agent))
      await Promise.allSettled([refreshProfiles(), refreshFleetRoster({ force: true })])

      notify({
        kind: 'success',
        message: `Deleted ${botName}.`
      })
      $pendingDeleteRequest.set(null)
    } catch (error) {
      notifyError(error, mode === 'bot' ? `Failed to delete ${botName}.` : `Failed to delete threads for ${botName}.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      onOpenChange={open => {
        if (!open) {
          handleClose()
        }
      }}
      open
    >
      <DialogContent className="max-w-md" data-slot="hb-delete-dialog">
        <DialogHeader>
          <div className="mb-2 flex items-center gap-3">
            <AgentOrb
              connectionId={agent.connectionId}
              interactive={false}
              profile={profile}
              size={mode === 'bot' ? 48 : 44}
            />
            <div className="min-w-0">
              <DialogTitle className="truncate">
                {mode === 'bot' ? `Delete ${botName}` : `Delete all threads for ${botName}`}
              </DialogTitle>
            </div>
          </div>
          <DialogDescription>
            {mode === 'bot'
              ? `Delete ${botName} and all ${count} attached ${threadWord}? This permanently deletes the Hermes profile and every conversation stored under it.`
              : `Delete all ${count} ${threadWord} for ${botName}? This permanently removes ${count} ${conversationWord} from your Hermes backend.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={busy} onClick={handleClose} type="button" variant="ghost">
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void handleConfirm()} type="button" variant="destructive">
            {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Trash2 aria-hidden className="size-4" />}
            {mode === 'bot' ? 'Delete Bot & Threads' : `Delete All Threads (${count})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
