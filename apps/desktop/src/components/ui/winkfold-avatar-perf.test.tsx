import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { $portalAgentAvatars } from '@/store/portal-agent-avatar'
import { $profileColors } from '@/store/profile'
import { $sessionStates } from '@/store/session-states'

import { AgentOrb } from './agent-orb'
import { WinkfoldAvatar } from './winkfold-avatar'

beforeEach(() => {
  $sessionStates.set({})
  $portalAgentAvatars.set({})
  $profileColors.set({})
})

afterEach(() => {
  cleanup()
  $sessionStates.set({})
  $portalAgentAvatars.set({})
  $profileColors.set({})
})

describe('WinkfoldAvatar and AgentOrb render isolation', () => {
  it('triggers zero re-renders across 20 $sessionStates mutations when showActivityDots is false', () => {
    let winkfoldRenders = 0
    let orbRenders = 0

    render(
      <>
        <Profiler
          id="winkfold"
          onRender={() => {
            winkfoldRenders += 1
          }}
        >
          <WinkfoldAvatar profile="atlas" showActivityDots={false} size={32} />
        </Profiler>
        <Profiler
          id="orb"
          onRender={() => {
            orbRenders += 1
          }}
        >
          <AgentOrb profile="atlas" showActivityDots={false} size={32} />
        </Profiler>
      </>
    )

    const initialWinkfold = winkfoldRenders
    const initialOrb = orbRenders
    expect(initialWinkfold).toBeGreaterThanOrEqual(1)
    expect(initialOrb).toBeGreaterThanOrEqual(1)

    for (let i = 0; i < 20; i += 1) {
      act(() => {
        $sessionStates.set({
          [`rt-stream-${i}`]: {
            awaitingResponse: false,
            busy: true,
            messages: []
          } as never
        })
      })
    }

    expect(winkfoldRenders).toBe(initialWinkfold)
    expect(orbRenders).toBe(initialOrb)
  })

  it('ignores unrelated bot avatar and color mutations', () => {
    let orbRenders = 0

    render(
      <Profiler
        id="orb-isolated"
        onRender={() => {
          orbRenders += 1
        }}
      >
        <AgentOrb profile="atlas" size={28} />
      </Profiler>
    )

    const initial = orbRenders

    act(() => {
      $portalAgentAvatars.set({ 'local:other-bot': { color: '#ff5500', index: 12 } })
      $profileColors.set({ 'other-bot': '#00aa88' })
    })

    expect(orbRenders).toBe(initial)
  })
})
