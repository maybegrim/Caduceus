import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $hermesBotActivePinnedKey,
  $hermesBotNewAgentRequested,
  $hermesBotNewGroupOpen,
  $hermesBotPinnedOrder
} from '@/app/chat/sidebar/portal/hermesbot-sidebar-state'
import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { openRosterBot } from '@/plugins/hermes-bots/roster-actions'
import { checkCaduceusAppUpdate } from '@/store/caduceus-app-updates'
import { $caduceusIntroOpen } from '@/store/caduceus-intro'
import { $activeGatewayProfile, $newChatProfile, $profiles } from '@/store/profile'
import { runExportProfileFlow, runImportProfileFlow } from '@/store/profile-share'
import { ThemeProvider } from '@/themes/context'

import { useCaduceusPaletteGroups } from './caduceus-bot-items'

vi.mock('@/plugins/hermes-bots/roster-actions', () => ({
  openRosterBot: vi.fn()
}))

vi.mock('@/app/chat/sidebar/simplified-new-session-model', () => ({
  startSimplifiedAgentSession: vi.fn()
}))

vi.mock('@/store/profile-share', () => ({
  runExportProfileFlow: vi.fn().mockResolvedValue(null),
  runImportProfileFlow: vi.fn().mockResolvedValue(null)
}))

vi.mock('@/store/caduceus-app-updates', () => ({
  checkCaduceusAppUpdate: vi.fn().mockResolvedValue(null)
}))

function TestHarness({ go, search = '' }: { go: (path: string) => () => void; search?: string }) {
  const { botsGroup, newThreadGroup, quickActionsGroup } = useCaduceusPaletteGroups({ go, search })

  return (
    <div>
      {botsGroup && (
        <section aria-label={botsGroup.heading}>
          <h3>{botsGroup.heading}</h3>
          {botsGroup.items.map(item => (
            <button data-item-id={item.id} key={item.id} onClick={() => item.run?.()} type="button">
              {item.leading}
              <span data-label="">{item.label}</span>
              {item.detail && <span>{item.detail}</span>}
            </button>
          ))}
        </section>
      )}
      {newThreadGroup && (
        <section aria-label={newThreadGroup.heading}>
          <h3>{newThreadGroup.heading}</h3>
          {newThreadGroup.items.map(item => (
            <button data-item-id={item.id} key={item.id} onClick={() => item.run?.()} type="button">
              {item.leading}
              <span>{item.label}</span>
            </button>
          ))}
        </section>
      )}
      <section aria-label={quickActionsGroup.heading}>
        <h3>{quickActionsGroup.heading}</h3>
        {quickActionsGroup.items.map(item => (
          <button data-item-id={item.id} key={item.id} onClick={() => item.run?.()} type="button">
            <span>{item.label}</span>
          </button>
        ))}
      </section>
    </div>
  )
}

function renderHarness(search = '', go: (path: string) => () => void = vi.fn(() => vi.fn())) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <TestHarness go={go} search={search} />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  $hermesBotActivePinnedKey.set(null)
  $hermesBotNewGroupOpen.set(false)
  $hermesBotPinnedOrder.set([])
  $caduceusIntroOpen.set(false)
  $activeGatewayProfile.set('default')
  $botMeta.set({
    atlas: { pinned: true, title: 'Atlas' },
    nova: { pinned: false, title: 'Nova' }
  } as never)
  $lastRoster.set([
    { is_default: true, name: 'default', title: 'Hermes' },
    { name: 'nova', title: 'Nova' },
    { name: 'atlas', title: 'Atlas' }
  ] as never)
  $profiles.set([
    { name: 'default', display_name: 'Hermes' },
    { name: 'atlas', display_name: 'Atlas' },
    { name: 'nova', display_name: 'Nova' }
  ] as never)
})

afterEach(() => {
  cleanup()
  $lastRoster.set([])
  $profiles.set([])
  $botMeta.set({})
})

describe('useCaduceusPaletteGroups', () => {
  it('lists pinned bots first with AgentOrb avatars and switches bot on click', () => {
    const { container } = renderHarness()
    const botsSection = screen.getByRole('region', { name: 'Bots' })
    const labels = Array.from(botsSection.querySelectorAll('button')).map(
      btn => btn.querySelector('[data-label]')?.textContent
    )

    expect(labels).toEqual(['Hermes', 'Atlas', 'Nova'])
    expect(container.querySelectorAll('[data-slot="winkfold-avatar"]').length).toBe(3)

    fireEvent.click(screen.getByRole('button', { name: /Atlas/i }))
    expect(openRosterBot).toHaveBeenCalledTimes(1)
    expect($hermesBotActivePinnedKey.get()).toBeTruthy()
  })

  it('surfaces New thread with <Bot> when searching and launches fresh thread on click', () => {
    renderHarness('new atlas')

    const button = screen.getByRole('button', { name: /New thread with Atlas/i })
    fireEvent.click(button)

    expect(startSimplifiedAgentSession).toHaveBeenCalledWith({
      connectionId: null,
      profile: 'atlas',
      targetProfile: 'atlas'
    })
  })

  it('registers all Caduceus Quick Actions and invokes their handlers', () => {
    const navigated: string[] = []
    const go = (path: string) => () => {
      navigated.push(path)
    }
    renderHarness('', go)

    const beforeNewAgent = $hermesBotNewAgentRequested.get()
    fireEvent.click(screen.getByRole('button', { name: 'New Bot…' }))
    expect($hermesBotNewAgentRequested.get()).toBe(beforeNewAgent + 1)

    fireEvent.click(screen.getByRole('button', { name: 'New Group Room…' }))
    expect($hermesBotNewGroupOpen.get()).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Open Kanban Board' }))
    expect(navigated).toContain('/kanban')

    fireEvent.click(screen.getByRole('button', { name: 'Customize Caduceus Studio…' }))
    expect($caduceusIntroOpen.get()).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Export Active Bot…' }))
    expect(runExportProfileFlow).toHaveBeenCalledWith('default', undefined)

    fireEvent.click(screen.getByRole('button', { name: 'Import Bot Archive…' }))
    expect(runImportProfileFlow).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Check for Caduceus Updates' }))
    expect(checkCaduceusAppUpdate).toHaveBeenCalledTimes(1)
    expect(navigated).toContain('/settings?tab=about')
  })

  it('exports the focused bot instead of default when another bot is focused', () => {
    $newChatProfile.set('atlas')
    renderHarness()

    fireEvent.click(screen.getByRole('button', { name: 'Export Active Bot…' }))
    expect(runExportProfileFlow).toHaveBeenCalledWith('atlas', undefined)
    $newChatProfile.set(null)
  })
})
