import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  closeSessionTile: vi.fn(),
  deleteBot: vi.fn(async () => undefined),
  deleteSession: vi.fn(async () => ({ ok: true })),
  delegateDeleteSession: vi.fn(async () => undefined),
  hasDelegate: false,
  notify: vi.fn(),
  notifyError: vi.fn(),
  refreshFleetRoster: vi.fn(async () => undefined),
  refreshProfiles: vi.fn(async () => []),
  startSimplifiedAgentSession: vi.fn()
}))

vi.mock('@/api/sessions', () => ({
  deleteSession: mocks.deleteSession
}))

vi.mock('@/plugins/hermes-bots/profile-ops', () => ({
  deleteBot: mocks.deleteBot
}))

vi.mock('@/store/fleet-roster', async importOriginal => {
  const actual = await importOriginal<typeof import('@/store/fleet-roster')>()

  return {
    ...actual,
    refreshFleetRoster: mocks.refreshFleetRoster
  }
})

vi.mock('@/store/profile', async importOriginal => {
  const actual = await importOriginal<typeof import('@/store/profile')>()

  return {
    ...actual,
    refreshProfiles: mocks.refreshProfiles
  }
})

vi.mock('@/store/notifications', () => ({
  notify: mocks.notify,
  notifyError: mocks.notifyError
}))

vi.mock('@/app/chat/sidebar/simplified-new-session-model', () => ({
  startSimplifiedAgentSession: mocks.startSimplifiedAgentSession
}))

vi.mock('@/store/session-states', async importOriginal => {
  const actual = await importOriginal<typeof import('@/store/session-states')>()

  return {
    ...actual,
    closeSessionTile: mocks.closeSessionTile,
    sessionTileDelegate: () => (mocks.hasDelegate ? { deleteSession: mocks.delegateDeleteSession } : null)
  }
})

import { agentKey, type SimplifiedAgent } from '@/app/chat/sidebar/use-simplified-agents'
import type { SessionInfo } from '@/hermes'
import { $openBotChat } from '@/plugins/hermes-bots/bot-state'
import { botRosterKey } from '@/plugins/hermes-bots/data'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { $sessions } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $removedSessionIds } from '@/store/session-removal'

import {
  collectBotDeleteTargets,
  deleteSingleThread,
  HermesBotDeleteDialog,
  requestDeleteBot,
  requestDeleteBotThreads
} from './hermesbot-delete-dialog'

const ATLAS_AGENT: SimplifiedAgent = {
  connectionId: null,
  gateway: 'local',
  id: 'atlas',
  label: 'Atlas',
  profile: 'atlas'
}

const ATLAS_BOT: RosterRow = {
  name: 'atlas',
  targetProfile: 'atlas'
}

const DEFAULT_AGENT: SimplifiedAgent = {
  connectionId: null,
  gateway: 'local',
  id: 'default',
  label: 'Hermes',
  profile: 'default'
}

const DEFAULT_BOT: RosterRow = {
  name: 'default',
  targetProfile: 'default'
}

const SESSIONS: SessionInfo[] = [
  { id: 'sess-1', profile: 'atlas', title: 'First thread' } as SessionInfo,
  { id: 'sess-2', profile: 'atlas', title: 'Second thread' } as SessionInfo
]

function renderDialog() {
  return render(
    <MemoryRouter>
      <HermesBotDeleteDialog />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hasDelegate = false
  $sessions.set([...SESSIONS])
  $removedSessionIds.set(new Set())
  $openBotChat.set(null)
  vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue(null)
  vi.spyOn($focusedAgentOwner, 'get').mockReturnValue(null)
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('HermesBotDeleteDialog', () => {
  it('deletes all attached threads in threads mode and updates stores', async () => {
    renderDialog()

    act(() => {
      requestDeleteBotThreads({ agent: ATLAS_AGENT, bot: ATLAS_BOT, sessions: SESSIONS })
    })

    expect(await screen.findByText('Delete all threads for Atlas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Delete All Threads \(2\)/ }))

    await waitFor(() => {
      expect(mocks.deleteSession).toHaveBeenCalledTimes(2)
    })

    expect(mocks.deleteSession).toHaveBeenCalledWith('sess-1', 'atlas')
    expect(mocks.deleteSession).toHaveBeenCalledWith('sess-2', 'atlas')
    expect(mocks.closeSessionTile).toHaveBeenCalledWith('sess-1')
    expect(mocks.closeSessionTile).toHaveBeenCalledWith('sess-2')
    expect($sessions.get()).toEqual([])
    expect(mocks.refreshFleetRoster).toHaveBeenCalledWith({ force: true })
    expect(mocks.deleteBot).not.toHaveBeenCalled()
  })

  it('deletes secondary threads and canonical main chat id and resolved_id without duplicates', async () => {
    const botWithCanonical: RosterRow = {
      ...ATLAS_BOT,
      canonical_session: {
        id: 'canon-root',
        resolved_id: 'canon-tip',
        title: 'Bot Chat'
      }
    }

    const targets = collectBotDeleteTargets(
      botWithCanonical,
      [SESSIONS[0]!, SESSIONS[0]!, SESSIONS[1]!],
      'atlas',
      null
    )
    expect(targets.map(row => row.id)).toEqual(['sess-1', 'sess-2', 'canon-tip', 'canon-root'])

    renderDialog()

    act(() => {
      requestDeleteBotThreads({ agent: ATLAS_AGENT, bot: botWithCanonical, sessions: SESSIONS })
    })

    expect(await screen.findByText('Delete all threads for Atlas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Delete All Threads \(4\)/ }))

    await waitFor(() => {
      expect(mocks.deleteSession).toHaveBeenCalledTimes(4)
    })

    expect(mocks.deleteSession).toHaveBeenCalledWith('sess-1', 'atlas')
    expect(mocks.deleteSession).toHaveBeenCalledWith('sess-2', 'atlas')
    expect(mocks.deleteSession).toHaveBeenCalledWith('canon-tip', 'atlas')
    expect(mocks.deleteSession).toHaveBeenCalledWith('canon-root', 'atlas')
    expect(mocks.refreshFleetRoster).toHaveBeenCalledWith({ force: true })
  })

  it('deletes canonical main chat even when sessions list is empty and resets focused view', async () => {
    const botWithCanonical: RosterRow = {
      ...ATLAS_BOT,
      canonical_session: {
        id: 'canon-only',
        title: 'Bot Chat'
      }
    }

    $sessions.set([])
    $openBotChat.set({
      key: botRosterKey(botWithCanonical),
      openedRegistryId: 'canon-only',
      openedSessionId: 'canon-only'
    })
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('canon-only')
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'atlas'
    })

    renderDialog()

    act(() => {
      requestDeleteBotThreads({ agent: ATLAS_AGENT, bot: botWithCanonical, sessions: [] })
    })

    expect(await screen.findByText('Delete all threads for Atlas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Delete All Threads \(1\)/ }))

    await waitFor(() => {
      expect(mocks.deleteSession).toHaveBeenCalledWith('canon-only', 'atlas')
    })

    expect($openBotChat.get()).toBeNull()
    expect(mocks.refreshFleetRoster).toHaveBeenCalledWith({ force: true })
    expect(mocks.startSimplifiedAgentSession).toHaveBeenCalledWith({
      connectionId: null,
      profile: 'atlas',
      targetProfile: 'atlas'
    })
  })

  it('deletes attached threads and profile in bot mode and clears pinned order', async () => {
    const key = agentKey(ATLAS_AGENT)
    window.localStorage.setItem('caduceus.pinned-bot-order.v1', JSON.stringify([key, 'local::nova']))

    renderDialog()

    act(() => {
      requestDeleteBot({ agent: ATLAS_AGENT, bot: ATLAS_BOT, sessions: SESSIONS })
    })

    expect(await screen.findByText('Delete Atlas')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Delete Bot & Threads/ }))

    await waitFor(() => {
      expect(mocks.deleteBot).toHaveBeenCalledWith(ATLAS_BOT)
    })

    expect(mocks.deleteSession).toHaveBeenCalledTimes(2)
    expect(mocks.refreshProfiles).toHaveBeenCalledTimes(1)
    expect(mocks.refreshFleetRoster).toHaveBeenCalledWith({ force: true })
    expect(JSON.parse(window.localStorage.getItem('caduceus.pinned-bot-order.v1') || '[]')).toEqual(['local::nova'])
  })

  it('refuses to open delete bot dialog for the default profile', () => {
    renderDialog()

    act(() => {
      requestDeleteBot({ agent: DEFAULT_AGENT, bot: DEFAULT_BOT, sessions: SESSIONS })
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.deleteBot).not.toHaveBeenCalled()
    expect(mocks.notify).toHaveBeenCalled()
  })

  it('deletes a single thread cleanly via delegate or fallback API', async () => {
    mocks.hasDelegate = true
    await deleteSingleThread(SESSIONS[0]!, { profile: 'atlas' })
    expect(mocks.delegateDeleteSession).toHaveBeenCalledWith('sess-1')
    expect(mocks.deleteSession).not.toHaveBeenCalled()

    mocks.hasDelegate = false
    await deleteSingleThread(SESSIONS[1]!, { profile: 'atlas' })
    expect(mocks.deleteSession).toHaveBeenCalledWith('sess-2', 'atlas')
    expect(mocks.closeSessionTile).toHaveBeenCalledWith('sess-2')
    expect($sessions.get().some(row => row.id === 'sess-2')).toBe(false)
  })
})
