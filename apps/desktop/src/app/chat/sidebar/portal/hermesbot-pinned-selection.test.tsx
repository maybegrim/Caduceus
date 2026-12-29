// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/hermes'
import { $openBotChat, $pendingBotOpen } from '@/plugins/hermes-bots/bot-state'
import { $botMeta, $lastRoster, botRosterKey } from '@/plugins/hermes-bots/data'
import { botWorkspaceOwnerKey } from '@/plugins/hermes-bots/routing'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { $focusedAgentOwner } from '@/store/focused-agent'
import { $activeGatewayProfile, $newChatConnectionId, $newChatProfile, $newChatRoute } from '@/store/profile'
import { $sessions } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $sessionTiles, type SessionTile } from '@/store/session-states'

import { agentKey, type SimplifiedAgent } from '../use-simplified-agents'

import { HermesBotPinnedShelf } from './hermesbot-pinned-bots'
import { $hermesBotActivePinnedKey, $hermesBotPinnedOrder } from './hermesbot-sidebar-state'

function makeAgent(profile: string, label = profile): SimplifiedAgent {
  return {
    connectionId: null,
    gateway: 'Local',
    id: profile,
    label,
    profile
  }
}

function makeRosterRow(name: string, overrides: Partial<RosterRow> = {}): RosterRow {
  return {
    name,
    ...overrides
  }
}

const DEFAULT_AGENT = makeAgent('default', 'Default')
const ATLAS_AGENT = makeAgent('atlas', 'Atlas')
const PINNED_AGENTS = [DEFAULT_AGENT, ATLAS_AGENT]

const DEFAULT_ROW = makeRosterRow('default', { is_default: true } as Partial<RosterRow>)
const ATLAS_ROW = makeRosterRow('atlas')
const SCOUT_ROW = makeRosterRow('scout')

function activeTileNames(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('[data-slot="hb-pinned-bot-tile"][data-active="true"]')).map(
    tile => tile.querySelector('.hb-pinned-bot-name')?.textContent ?? ''
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
  $hermesBotPinnedOrder.set([agentKey(DEFAULT_AGENT), agentKey(ATLAS_AGENT)])
  $hermesBotActivePinnedKey.set(null)
  $openBotChat.set(null)
  $pendingBotOpen.set(null)
  $sessions.set([])
  $sessionTiles.set([])
  $activeGatewayProfile.set('default')
  $newChatProfile.set(null)
  $newChatConnectionId.set(null)
  $newChatRoute.set(null)
  $botMeta.set({
    atlas: { pinned: true },
    scout: { pinned: false }
  })
  $lastRoster.set([DEFAULT_ROW, ATLAS_ROW, SCOUT_ROW])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('HermesBotPinnedShelf active selection', () => {
  it('highlights only the pinned bot whose canonical chat is open', () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('canon-atlas')
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'atlas'
    })
    $openBotChat.set({
      key: botRosterKey(ATLAS_ROW),
      openedRegistryId: 'canon-atlas',
      openedSessionId: 'canon-atlas'
    })
    $hermesBotActivePinnedKey.set(agentKey(DEFAULT_AGENT))

    const { container } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual(['Atlas'])
  })

  it('highlights the active pinned bot on a new empty draft chat despite a stale active pinned key', async () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue(null)
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'atlas'
    })
    $hermesBotActivePinnedKey.set(agentKey(DEFAULT_AGENT))

    const { container } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual(['Atlas'])
    await waitFor(() => {
      expect($hermesBotActivePinnedKey.get()).toBe(agentKey(ATLAS_AGENT))
    })
  })

  it('highlights zero pinned bots and clears stale active key when an unpinned bot draft is active', async () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue(null)
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'scout'
    })
    $hermesBotActivePinnedKey.set(agentKey(DEFAULT_AGENT))

    const { container } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual([])
    await waitFor(() => {
      expect($hermesBotActivePinnedKey.get()).toBeNull()
    })
  })

  it('highlights zero pinned bots when an unpinned bot canonical chat or thread is focused', async () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('scout-canon')
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'scout'
    })
    $openBotChat.set({
      key: botRosterKey(SCOUT_ROW),
      openedRegistryId: 'scout-canon',
      openedSessionId: 'scout-canon'
    })
    $hermesBotActivePinnedKey.set(agentKey(ATLAS_AGENT))

    const { container, rerender } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual([])
    await waitFor(() => {
      expect($hermesBotActivePinnedKey.get()).toBeNull()
    })

    $openBotChat.set(null)
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('scout-thread-1')
    $sessions.set([
      { connection_id: 'local', id: 'scout-thread-1', profile: 'scout', title: 'Side thread' } as SessionInfo
    ])
    rerender(<HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />)

    expect(activeTileNames(container)).toEqual([])
  })

  it('highlights the pinned bot for an older thread present in $sessions or $sessionTiles but absent from sessionsByAgent', () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('atlas-old-1')
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue(null)
    $sessions.set([
      { connection_id: 'local', id: 'atlas-old-1', profile: 'atlas', title: 'Older thread' } as SessionInfo
    ])

    const { container, rerender } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual(['Atlas'])

    $sessions.set([])
    $sessionTiles.set([
      {
        ownerProfile: 'atlas',
        storedSessionId: 'atlas-old-tile',
        workspaceMode: 'bots',
        workspaceOwnerKey: botWorkspaceOwnerKey(ATLAS_ROW)
      } as SessionTile
    ])
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('atlas-old-tile')
    rerender(<HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />)

    expect(activeTileNames(container)).toEqual(['Atlas'])
  })

  it('follows $pendingBotOpen while switching to a pinned or unpinned bot', () => {
    vi.spyOn($focusedStoredSessionId, 'get').mockReturnValue('canon-default')
    vi.spyOn($focusedAgentOwner, 'get').mockReturnValue({
      connectionId: 'local',
      profile: 'default'
    })
    $pendingBotOpen.set({ generation: 2, key: botRosterKey(ATLAS_ROW) })

    const { container, rerender } = render(
      <HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )

    expect(activeTileNames(container)).toEqual(['Atlas'])

    $pendingBotOpen.set({ generation: 3, key: botRosterKey(SCOUT_ROW) })
    rerender(<HermesBotPinnedShelf agents={PINNED_AGENTS} sessionsByAgent={new Map<string, SessionInfo[]>()} />)

    expect(activeTileNames(container)).toEqual([])
  })
})
