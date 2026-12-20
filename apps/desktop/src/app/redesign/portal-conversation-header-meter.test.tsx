import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $workspaceIsPage } from '@/app/routes'
import { $lastRoster } from '@/plugins/hermes-bots/data'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { setInterfaceMode } from '@/store/interface-mode'
import { $activeGatewayProfile, $newChatConnectionId, $newChatProfile, $newChatRoute } from '@/store/profile'
import { $activeSessionId, $busy, $currentUsage, $selectedStoredSessionId, $sessions, setConnection } from '@/store/session'
import { $shellChoice } from '@/store/shell-variant'

import { PortalConversationHeader } from './portal-conversation-header'

const onRequestMock = vi.fn()

vi.mock('@/app/shell/hooks/use-compact-conversation', () => ({
  useCompactConversation: () => ({
    busy: false,
    onRequest: onRequestMock,
    pending: false,
    unavailable: false
  })
}))

function Wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
}

describe('PortalConversationHeader context meter', () => {
  beforeEach(() => {
    onRequestMock.mockReset()
    $shellChoice.set(true)
    setInterfaceMode('advanced')
    $workspaceIsPage.set(false)
    $activeGatewayProfile.set('default')
    $newChatProfile.set(null)
    $newChatConnectionId.set(null)
    $newChatRoute.set(null)
    $selectedStoredSessionId.set(null)
    $activeSessionId.set('rt-1')
    $busy.set(false)
    $sessions.set([])
    $lastRoster.set([{ active: true, is_default: true, name: 'default', title: 'Hermes' } as unknown as RosterRow])
    setConnection({ connectionId: 'local', mode: 'local', url: 'http://127.0.0.1:19420' } as never)
    $currentUsage.set({
      calls: 0,
      context_max: 0,
      context_percent: 0,
      context_used: 0,
      input: 0,
      output: 0,
      total: 0
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('stays hidden when active context usage is zero', () => {
    const { container } = render(
      <Wrapper>
        <PortalConversationHeader paneId="workspace" />
      </Wrapper>
    )

    expect(container.querySelector('[data-slot="hb-header-context-meter"]')).toBeNull()
  })

  it('renders amber tone between 70-89%, rose at 90%+, and opens compact popover', () => {
    $currentUsage.set({
      calls: 4,
      context_max: 128_000,
      context_percent: 78,
      context_used: 99_840,
      input: 99_840,
      output: 1200,
      total: 101_040
    })

    const view = render(
      <Wrapper>
        <PortalConversationHeader paneId="workspace" />
      </Wrapper>
    )

    const meter = view.container.querySelector('[data-slot="hb-header-context-meter"]')!
    expect(meter).not.toBeNull()
    expect(meter.textContent).toContain('78%')
    expect(meter.className).toContain('text-amber-400')

    fireEvent.click(meter)
    fireEvent.click(screen.getByRole('button', { name: /Compact conversation/i }))
    expect(onRequestMock).toHaveBeenCalledTimes(1)

    $currentUsage.set({
      calls: 6,
      context_max: 128_000,
      context_percent: 93,
      context_used: 119_040,
      input: 119_040,
      output: 1200,
      total: 120_240
    })
    view.rerender(
      <Wrapper>
        <PortalConversationHeader paneId="workspace" />
      </Wrapper>
    )

    const hotMeter = view.container.querySelector('[data-slot="hb-header-context-meter"]')!
    expect(hotMeter.textContent).toContain('93%')
    expect(hotMeter.className).toContain('text-rose-400')
  })
})
