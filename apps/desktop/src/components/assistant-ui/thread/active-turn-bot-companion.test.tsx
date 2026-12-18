import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PRIMARY_SESSION_VIEW, SessionViewProvider } from '@/app/chat/session-view'
import { resetCaduceusTurnCompanion, setCaduceusTurnCompanion } from '@/store/caduceus-turn-companion'
import { $activeGatewayProfile } from '@/store/profile'

import { ActiveTurnBotCompanion } from './active-turn-bot-companion'

function renderCompanion(active: boolean) {
  return render(
    <SessionViewProvider value={PRIMARY_SESSION_VIEW}>
      <ActiveTurnBotCompanion active={active} />
    </SessionViewProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  $activeGatewayProfile.set('default')
  resetCaduceusTurnCompanion()
})

afterEach(() => {
  cleanup()
  resetCaduceusTurnCompanion()
  vi.useRealTimers()
})

describe('ActiveTurnBotCompanion', () => {
  it('renders null initially when inactive', () => {
    const { container } = renderCompanion(false)

    expect(container.querySelector('[data-slot="caduceus-turn-bot-companion"]')).toBeNull()
  })

  it('mounts with active state and AgentOrb while active, then exits smoothly and unmounts after 340ms', () => {
    const { container, rerender } = renderCompanion(true)
    const companion = container.querySelector('[data-slot="caduceus-turn-bot-companion"]')

    expect(companion).not.toBeNull()
    expect(companion?.getAttribute('aria-hidden')).toBe('true')
    expect(companion?.getAttribute('data-state')).toBe('active')
    expect(companion?.querySelector('[data-slot="winkfold-avatar"]')).not.toBeNull()

    rerender(
      <SessionViewProvider value={PRIMARY_SESSION_VIEW}>
        <ActiveTurnBotCompanion active={false} />
      </SessionViewProvider>
    )

    const exiting = container.querySelector('[data-slot="caduceus-turn-bot-companion"]')
    expect(exiting).not.toBeNull()
    expect(exiting?.getAttribute('data-state')).toBe('exiting')

    act(() => {
      vi.advanceTimersByTime(340)
    })

    expect(container.querySelector('[data-slot="caduceus-turn-bot-companion"]')).toBeNull()
  })

  it('respects enabled, size, and floatMotion preferences from $caduceusTurnCompanion', () => {
    setCaduceusTurnCompanion({ enabled: false })
    const { container, rerender } = renderCompanion(true)
    expect(container.querySelector('[data-slot="caduceus-turn-bot-companion"]')).toBeNull()

    act(() => {
      setCaduceusTurnCompanion({ enabled: true, floatMotion: false, size: 'large' })
    })
    rerender(
      <SessionViewProvider value={PRIMARY_SESSION_VIEW}>
        <ActiveTurnBotCompanion active />
      </SessionViewProvider>
    )

    const companion = container.querySelector('[data-slot="caduceus-turn-bot-companion"]')
    const avatar = companion?.querySelector<HTMLElement>('[data-slot="winkfold-avatar"]')
    expect(companion?.getAttribute('data-float')).toBe('false')
    expect(avatar?.style.width).toBe('42px')
    expect(avatar?.style.height).toBe('42px')
  })
})
