import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DROPDOWN_KIT } from '@/components/ui/actions-menu'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { $activeGatewayProfile, $newChatConnectionId, $newChatProfile, $newChatRoute } from '@/store/profile'
import { $selectedStoredSessionId, $sessions } from '@/store/session'
import { $sessionTiles } from '@/store/session-states'
import { $updateStatus } from '@/store/updates'

import { ShellMenuItems } from './shell-menu-items'

const startSimplifiedAgentSessionMock = vi.fn()

vi.mock('@/app/chat/sidebar/simplified-new-session-model', () => ({
  startSimplifiedAgentSession: (...args: unknown[]) => startSimplifiedAgentSessionMock(...args)
}))

function LocationProbe() {
  const { pathname } = useLocation()

  return <output data-testid="location-pathname">{pathname}</output>
}

function mountShellMenu(
  primaryOnly = false,
  options?: { chatSurfaceAnchor?: string | null; initialEntry?: string }
) {
  return render(
    <MemoryRouter initialEntries={[options?.initialEntry ?? '/']}>
      <LocationProbe />
      <DropdownMenu open>
        <DropdownMenuContent>
          <ShellMenuItems
            chatSurfaceAnchor={options?.chatSurfaceAnchor}
            kit={DROPDOWN_KIT}
            primaryOnly={primaryOnly}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </MemoryRouter>
  )
}

afterEach(() => {
  startSimplifiedAgentSessionMock.mockReset()
  $selectedStoredSessionId.set(null)
  $sessions.set([])
  $sessionTiles.set([])
  $newChatProfile.set(null)
  $newChatConnectionId.set(null)
  $newChatRoute.set(null)
  $activeGatewayProfile.set('default')
  $updateStatus.set(null)
  cleanup()
})

describe('ShellMenuItems update row (#165407)', () => {
  it('keeps the window menu to actions for what was clicked: no Update Hermes row', () => {
    mountShellMenu()

    expect(screen.getByText('New session')).toBeTruthy()
    expect(screen.getByText('Settings')).toBeTruthy()
    expect(screen.queryByText('Update Hermes')).toBeNull()
  })

  it('does not add an Update Hermes row when an update is actually waiting', () => {
    $updateStatus.set({ supported: true, updateAvailable: true, behind: 3 })

    mountShellMenu()

    expect(screen.queryByText('Update Hermes')).toBeNull()
  })

  it('does not add an Update Hermes row to the compact (primary-only) shell menu', () => {
    mountShellMenu(true)

    expect(screen.getByText('New session')).toBeTruthy()
    expect(screen.getByText('Settings')).toBeTruthy()
    expect(screen.queryByText('Update Hermes')).toBeNull()
  })
})

describe('ShellMenuItems new chat bot targeting', () => {
  it('starts a new session with the active chat window bot instead of falling back to default', () => {
    $activeGatewayProfile.set('default')
    $newChatProfile.set('scout')

    mountShellMenu(false, { chatSurfaceAnchor: 'workspace', initialEntry: '/' })
    fireEvent.click(screen.getByText('New session'))

    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledTimes(1)
    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledWith({
      connectionId: null,
      profile: 'scout',
      targetProfile: 'scout'
    })
  })

  it('targets the right-clicked split chat tile bot when invoked inside a session tile', () => {
    $newChatProfile.set('scout')
    $sessionTiles.set([
      {
        ownerProfile: 'atlas',
        storedSessionId: 'tile-atlas-1'
      }
    ])

    mountShellMenu(false, { chatSurfaceAnchor: 'session-tile:tile-atlas-1', initialEntry: '/' })
    fireEvent.click(screen.getByText('New session'))

    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledTimes(1)
    expect(startSimplifiedAgentSessionMock).toHaveBeenCalledWith({
      connectionId: null,
      profile: 'atlas',
      targetProfile: 'atlas'
    })
  })

  it('falls back to navigating to the new chat route on non-chat pages', () => {
    $newChatProfile.set('scout')

    mountShellMenu(false, { chatSurfaceAnchor: null, initialEntry: '/settings' })
    fireEvent.click(screen.getByText('New session'))

    expect(startSimplifiedAgentSessionMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('location-pathname').textContent).toBe('/')
  })
})
