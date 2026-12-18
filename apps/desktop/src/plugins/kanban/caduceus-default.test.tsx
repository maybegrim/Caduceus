import { ROUTES_AREA, SIDEBAR_NAV_AREA } from '@hermes/plugin-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { $pluginDecisions, pluginActive } from '@/contrib/plugins-store'

import kanbanPlugin from './plugin'

describe('kanban plugin caduceus defaults', () => {
  beforeEach(() => {
    $pluginDecisions.set({})
  })

  it('ships enabled by default while respecting an explicit user disable choice', () => {
    expect(kanbanPlugin.id).toBe('kanban')
    expect(kanbanPlugin.defaultEnabled).toBe(true)
    expect(pluginActive(kanbanPlugin.id, kanbanPlugin.defaultEnabled)).toBe(true)

    $pluginDecisions.set({ [kanbanPlugin.id]: false })
    expect(pluginActive(kanbanPlugin.id, kanbanPlugin.defaultEnabled)).toBe(false)
  })

  it('registers the /kanban route and slim-rail sidebar nav entry', () => {
    const contributions: Array<{ id: string; area: string; order?: number; data?: Record<string, unknown> }> = []
    const ctx = {
      i18n: {
        register: vi.fn(),
        onLocaleChange: vi.fn(() => () => undefined),
        t: (key: string) => key
      },
      onDispose: vi.fn(),
      os: { platform: 'win32' },
      registerMany: vi.fn((items: typeof contributions) => {
        contributions.push(...items)
        return () => undefined
      }),
      rest: vi.fn(() => Promise.resolve({ boards: [], current: '' })),
      socket: Object.assign(vi.fn(() => ({ close: vi.fn(), on: vi.fn(() => () => undefined) })), {
        subscribe: vi.fn(() => () => undefined)
      }),
      storage: { get: vi.fn(), set: vi.fn(), remove: vi.fn() }
    }

    kanbanPlugin.register(ctx as never)

    const routeEntry = contributions.find(entry => entry.area === ROUTES_AREA)
    expect(routeEntry?.data?.path).toBe('/kanban')

    const navEntry = contributions.find(entry => entry.area === SIDEBAR_NAV_AREA)
    expect(navEntry?.data).toMatchObject({
      codicon: 'project',
      path: '/kanban'
    })
  })
})
