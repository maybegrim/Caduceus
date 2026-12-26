// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/hermes'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import type { RosterRow } from '@/plugins/hermes-bots/types'
import { $caduceusChatFollow, resetCaduceusChatFollow } from '@/store/caduceus-chat-follow'
import { setInterfaceMode } from '@/store/interface-mode'
import { $activeGatewayProfile, $newChatConnectionId, $newChatProfile, $newChatRoute, $profiles } from '@/store/profile'
import {
  $selectedStoredSessionId,
  $sessions,
  _resetSessionOwnerHintsForTests,
  setConnection,
  setSessionOwnerHint
} from '@/store/session'
import { $shellChoice } from '@/store/shell-variant'
import { $workspaceIsPage } from '@/app/routes'
import { $layoutTree } from '@/components/pane-shell/tree/store'
import * as model from '@/components/pane-shell/tree/model'

import { HermesBotTopBarLeading } from './hermesbot-pinned-thread-bar'
import { PortalConversationHeader, usePortalZoneHeader } from './portal-conversation-header'

const startSimplifiedAgentSessionMock = vi.fn()

vi.mock('@/app/chat/sidebar/simplified-new-session-model', async importOriginal => {
  const actual = await importOriginal<typeof import('@/app/chat/sidebar/simplified-new-session-model')>()

  return {
    ...actual,
    startSimplifiedAgentSession: (...args: unknown[]) => startSimplifiedAgentSessionMock(...args)
  }
})

function Wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
}

beforeEach(() => {
  startSimplifiedAgentSessionMock.mockClear()
  _resetSessionOwnerHintsForTests()
  $shellChoice.set(true)
  setInterfaceMode('advanced')
  $workspaceIsPage.set(false)
  $activeGatewayProfile.set('default')
  $newChatProfile.set(null)
  $newChatConnectionId.set(null)
  $newChatRoute.set(null)
  $selectedStoredSessionId.set(null)
  $sessions.set([])
  $profiles.set([])
  $botMeta.set({})
  $lastRoster.set([])
  resetCaduceusChatFollow()
  setConnection({ connectionId: 'local', mode: 'local', url: 'http://127.0.0.1:19420' } as never)
})

afterEach(() => {
  cleanup()
  resetCaduceusChatFollow()
  _resetSessionOwnerHintsForTests()
})

describe('header single new-thread button and bot targeting', () => {
  it('sets hideNewTab: true in conversation zones so upstream duplicate + tab button never renders', () => {
    const group = model.group(['workspace'], { active: 'workspace', id: 'main' })
    $layoutTree.set(group)

    const { result } = renderHook(
      () =>
        usePortalZoneHeader(group, {
          active: 'workspace',
          isCollapsePane: () => false,
          paneFor: () => ({ area: 'panes', data: { placement: 'main' }, id: 'workspace', render: () => null, title: 'Chat' }),
          shown: ['workspace']
        }),
      { wrapper: Wrapper }
    )

    expect(result.current.hideNewTab).toBe(true)
    expect(result.current.conversationBar).toBe(true)
  })

  it('renders zero duplicate + buttons in HermesBotTopBarLeading for pinned bots with threads', () => {
    const defaultRow = { active: true, is_default: true, name: 'default', title: 'Hermes' } as unknown as RosterRow
    const threadRow = {
      id: 'sess-1',
      last_active: Date.now() / 1000,
      profile: 'default',
      title: 'Pinned thread'
    } as unknown as SessionInfo

    $lastRoster.set([defaultRow])
    $sessions.set([threadRow])
    $selectedStoredSessionId.set('sess-1')
    setSessionOwnerHint('sess-1', { connectionId: 'local', profile: 'default' })

    const { container } = render(
      <Wrapper>
        <HermesBotTopBarLeading paneId="workspace" />
      </Wrapper>
    )

    expect(container.querySelector('[data-slot="hb-pinned-thread-tabs"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="hb-top-new-thread"]')).toBeNull()
    expect(container.querySelector('[data-slot="hb-pinned-new-thread"]')).toBeNull()
  })

  it('clicking + Thread creates a new thread on the currently viewed non-default bot', () => {
    const gbotRow = { active: true, name: 'gbot', title: 'GBot' } as unknown as RosterRow
    const threadRow = {
      connection_id: 'local',
      id: 'gbot-thread-1',
      last_active: Date.now() / 1000,
      profile: 'gbot',
      title: 'GBot chat'
    } as unknown as SessionInfo

    $lastRoster.set([gbotRow])
    $botMeta.set({ 'local::gbot': { title: 'GBot' }, gbot: { title: 'GBot' } })
    $sessions.set([threadRow])
    $selectedStoredSessionId.set('gbot-thread-1')
    setSessionOwnerHint('gbot-thread-1', { connectionId: 'local', profile: 'gbot' })

    const { container } = render(
      <Wrapper>
        <PortalConversationHeader paneId="workspace" />
      </Wrapper>
    )

    const buttons = container.querySelectorAll('[data-slot="hb-header-new-thread"]')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].getAttribute('aria-label')).toBe('New thread with GBot')

    fireEvent.click(buttons[0])

    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledTimes(1)
    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledWith({
      connectionId: 'local',
      profile: 'gbot',
      targetProfile: 'gbot'
    })
  })

  it('toggles alwaysFollowLatest from the header follow button', () => {
    const { container } = render(
      <Wrapper>
        <PortalConversationHeader paneId="workspace" />
      </Wrapper>
    )

    const toggle = container.querySelector('[data-slot="hb-header-follow-toggle"]') as HTMLButtonElement
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect($caduceusChatFollow.get().alwaysFollowLatest).toBe(false)

    fireEvent.click(toggle)
    expect($caduceusChatFollow.get().alwaysFollowLatest).toBe(true)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.getAttribute('data-active')).toBe('true')

    fireEvent.click(toggle)
    expect($caduceusChatFollow.get().alwaysFollowLatest).toBe(false)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })
})
