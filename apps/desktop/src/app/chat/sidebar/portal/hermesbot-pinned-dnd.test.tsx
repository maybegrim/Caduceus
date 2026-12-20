// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/hermes'
import { $pendingBotOpen } from '@/plugins/hermes-bots/bot-state'
import { $botMeta, $lastRoster, botRosterKey } from '@/plugins/hermes-bots/data'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { $profiles } from '@/store/profile'
import { $unreadFinishedSessionIds } from '@/store/session'
import { $unreadFinishedMarkers } from '@/store/session-unread'
import { stubMenuDomApis } from '@/test/jsdom'

import { SimplifiedBotChatRow } from '../simplified-bot-chat-row'
import { agentKey, type SimplifiedAgent } from '../use-simplified-agents'

import { HermesBotPinnedShelf } from './hermesbot-pinned-bots'
import {
  $hermesBotDraggingKey,
  $hermesBotPinnedOrder,
  HERMESBOT_BOT_DRAG_MIME,
  removePinnedBotOrder,
  reorderPinnedBotOrder,
  sortPinnedAgents,
  upsertPinnedBotOrder
} from './hermesbot-sidebar-state'

const saveBotMetaMock = vi.fn().mockResolvedValue(undefined)

vi.mock('@/plugins/hermes-bots/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/plugins/hermes-bots/data')>()

  return {
    ...actual,
    saveBotMeta: (...args: unknown[]) => saveBotMetaMock(...args)
  }
})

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
    active: true,
    name,
    ...overrides
  } as RosterRow
}

function makeDataTransfer(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial))

  return {
    dropEffect: 'move',
    effectAllowed: 'move',
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => {
      store.set(type, value)
    },
    types: Array.from(store.keys())
  }
}

beforeEach(() => {
  stubMenuDomApis()
  saveBotMetaMock.mockClear()
  $hermesBotDraggingKey.set(null)
  $hermesBotPinnedOrder.set([])
  $pendingBotOpen.set(null)
  $botMeta.set({})
  $lastRoster.set([])
  $profiles.set([])
  $unreadFinishedSessionIds.set([])
  $unreadFinishedMarkers.set({})
  globalThis.localStorage?.removeItem('caduceus.pinned-bot-order.v1')
})

afterEach(() => {
  cleanup()
})

describe('hermesbot pinned order helpers', () => {
  it('sorts, upserts, reorders, and removes pinned bot order cleanly', () => {
    const a = makeAgent('alpha', 'Alpha')
    const b = makeAgent('beta', 'Beta')
    const c = makeAgent('gamma', 'Gamma')
    const kA = agentKey(a)
    const kB = agentKey(b)
    const kC = agentKey(c)

    upsertPinnedBotOrder(kB)
    upsertPinnedBotOrder(kC)
    upsertPinnedBotOrder(kA, 0)

    expect($hermesBotPinnedOrder.get()).toEqual([kA, kB, kC])
    expect(sortPinnedAgents([c, b, a], $hermesBotPinnedOrder.get()).map(item => item.profile)).toEqual([
      'alpha',
      'beta',
      'gamma'
    ])

    reorderPinnedBotOrder(kC, kA, 'before')
    expect($hermesBotPinnedOrder.get()).toEqual([kC, kA, kB])

    reorderPinnedBotOrder(kC, kB, 'after')
    expect($hermesBotPinnedOrder.get()).toEqual([kA, kB, kC])

    removePinnedBotOrder(kB)
    expect($hermesBotPinnedOrder.get()).toEqual([kA, kC])
  })
})

describe('HermesBotPinnedShelf drag-and-drop', () => {
  it('shows empty-shelf drop zone only while dragging a bot', () => {
    const sessions = new Map<string, SessionInfo[]>()
    const { container, rerender } = render(<HermesBotPinnedShelf agents={[]} sessionsByAgent={sessions} />)

    expect(container.querySelector('[data-slot="hb-pinned-drop-zone"]')).toBeNull()

    $hermesBotDraggingKey.set(agentKey(makeAgent('research')))
    rerender(<HermesBotPinnedShelf agents={[]} sessionsByAgent={sessions} />)

    expect(screen.getByText('Drop here to pin')).toBeTruthy()
    expect(container.querySelector('[data-slot="hb-pinned-drop-zone"]')).not.toBeNull()
  })

  it('pins an unpinned bot when dropped onto the pinned shelf and updates order', () => {
    const pinnedAgent = makeAgent('default', 'Default')
    const unpinnedAgent = makeAgent('research', 'Research')
    const unpinnedKey = agentKey(unpinnedAgent)
    const rosterRow = makeRosterRow('research', { title: 'Research' })

    $lastRoster.set([makeRosterRow('default'), rosterRow])

    const { container } = render(
      <HermesBotPinnedShelf agents={[pinnedAgent]} sessionsByAgent={new Map<string, SessionInfo[]>()} />
    )
    const shelf = container.querySelector('[data-slot="hb-pinned-bots-shelf"]') as HTMLElement
    const dt = makeDataTransfer({ [HERMESBOT_BOT_DRAG_MIME]: unpinnedKey })

    $hermesBotDraggingKey.set(unpinnedKey)
    fireEvent.dragOver(shelf, { dataTransfer: dt })
    expect(shelf.getAttribute('data-drop-target')).toBe('true')

    fireEvent.drop(shelf, { dataTransfer: dt })

    expect(saveBotMetaMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'research' }), { pinned: true })
    expect($hermesBotPinnedOrder.get()).toContain(unpinnedKey)
  })

  it('reorders two pinned bots on drag-and-drop and persists order', () => {
    const first = makeAgent('alpha', 'Alpha')
    const second = makeAgent('beta', 'Beta')
    const kFirst = agentKey(first)
    const kSecond = agentKey(second)

    $hermesBotPinnedOrder.set([kFirst, kSecond])
    $lastRoster.set([makeRosterRow('alpha'), makeRosterRow('beta')])

    render(<HermesBotPinnedShelf agents={[first, second]} sessionsByAgent={new Map<string, SessionInfo[]>()} />)

    const tiles = screen.getAllByRole('button')
    const secondTile = tiles[1]
    const firstTile = tiles[0]

    vi.spyOn(firstTile, 'getBoundingClientRect').mockReturnValue({
      bottom: 80,
      height: 80,
      left: 0,
      right: 84,
      toJSON: () => ({}),
      top: 0,
      width: 84,
      x: 0,
      y: 0
    })

    const dt = makeDataTransfer({ [HERMESBOT_BOT_DRAG_MIME]: kSecond })

    fireEvent.dragStart(secondTile, { dataTransfer: dt })
    fireEvent.dragOver(firstTile, { clientX: 10, dataTransfer: dt })
    fireEvent.drop(firstTile, { clientX: 10, dataTransfer: dt })

    expect($hermesBotPinnedOrder.get()).toEqual([kSecond, kFirst])
    expect(JSON.parse(globalThis.localStorage.getItem('caduceus.pinned-bot-order.v1') ?? '[]')).toEqual([
      kSecond,
      kFirst
    ])
  })

  it('shows a deduplicated unread pill and full context menu parity including canonical delete count', () => {
    const agent = makeAgent('atlas', 'Atlas')
    const row = makeRosterRow('atlas', {
      canonical_session: { id: 'canon-1', title: 'Bot Chat' }
    })
    const sessions = new Map<string, SessionInfo[]>([
      [agentKey(agent), [{ id: 'sess-1', profile: 'atlas', title: 'One' } as SessionInfo]]
    ])

    $lastRoster.set([row])
    $unreadFinishedSessionIds.set(['sess-1', 'canon-1'])
    $unreadFinishedMarkers.set({ atlas: ['sess-1'] })

    const { container } = render(<HermesBotPinnedShelf agents={[agent]} sessionsByAgent={sessions} />)

    expect(container.querySelector('[data-slot="hb-pinned-bot-unread"]')?.textContent).toBe('2')

    const tile = screen.getByRole('button', { name: /Atlas/ })
    fireEvent.contextMenu(tile)

    expect(screen.getByRole('menuitem', { name: 'Open Atlas' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'New Thread' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Bot Settings…' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Bot Routines…' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Export Bot' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Unpin Bot' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Delete All Threads (2)…' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Delete Bot & Threads…' })).toBeTruthy()
  })
})

describe('SimplifiedBotChatRow loading avatar stability', () => {
  it('keeps AgentOrb rendered instead of replacing it with a loading spinner when opening', () => {
    const agent = makeAgent('eventserver-bot', 'eventserver-bot')
    const row = makeRosterRow('eventserver-bot')

    $lastRoster.set([row])
    $pendingBotOpen.set({ generation: 1, key: botRosterKey(row) })

    const { container } = render(<SimplifiedBotChatRow agent={agent} />)

    expect(container.querySelector('[data-slot="winkfold-avatar"]')).not.toBeNull()
    expect(container.querySelector('.codicon-loading')).toBeNull()
  })
})
