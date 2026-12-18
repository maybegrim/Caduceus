import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TRANSLATIONS } from '@/i18n'
import { normalize } from '@/lib/text'
import { $connection } from '@/store/session'
import { $shellChoice } from '@/store/shell-variant'
import { ThemeProvider } from '@/themes/context'

import { appearanceAdvancedCopy } from './appearance-advanced-copy'
import { appearanceOverviewCopy } from './appearance-overview-copy'
import { AppearanceSettings } from './appearance-settings'
import {
  SETTING_IDS,
  settingElementId,
  type SettingSearchTarget,
  settingSearchTargets
} from './settings-manifest'

const paletteMatches = (target: SettingSearchTarget, query: string): boolean => {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  const haystack = normalize([target.label, target.description ?? '', ...target.keywords].join(' '))

  return terms.every(term => haystack.includes(term))
}

const matchedIds = (query: string): string[] =>
  settingSearchTargets(TRANSLATIONS.en)
    .filter(target => paletteMatches(target, query))
    .map(target => target.id)

const target = (id: string): SettingSearchTarget =>
  settingSearchTargets(TRANSLATIONS.en).find(candidate => candidate.id === id)!

const REDESIGN_QUERIES: ReadonlyArray<readonly [query: string, id: string, label: string]> = [
  ['Interface scale', SETTING_IDS.appearance.uiScale, 'Interface scale'],
  ['Tool calls', SETTING_IDS.appearance.toolView, 'Tool calls'],
  ['Link previews', SETTING_IDS.appearance.embeds, 'Link previews'],
  ['reading width', SETTING_IDS.appearance.readingWidth, 'Reading width']
]

beforeEach(() => {
  $shellChoice.set(true)
})

afterEach(() => {
  cleanup()
  $shellChoice.set(null)
  vi.unstubAllGlobals()
})

describe('Appearance settings in search', () => {
  it('finds every kept row by the name the page prints', () => {
    for (const [query, id, label] of REDESIGN_QUERIES) {
      expect(matchedIds(query), query).toContain(id)
      expect(target(id).label, query).toBe(label)
    }
  })

  it('still finds renamed rows by their classic names', () => {
    for (const [query, id] of [
      ['UI Scale', SETTING_IDS.appearance.uiScale],
      ['Tool Call Display', SETTING_IDS.appearance.toolView],
      ['Inline Embeds', SETTING_IDS.appearance.embeds]
    ] as const) {
      expect(matchedIds(query), query).toContain(id)
    }
  })

  it('uses the words from the same copy modules the pages read', () => {
    const advanced = appearanceAdvancedCopy('en')

    expect(target(SETTING_IDS.appearance.uiScale).label).toBe(advanced.interfaceScale[0])
    expect(target(SETTING_IDS.appearance.toolView).label).toBe(advanced.toolCalls[0])
    expect(target(SETTING_IDS.appearance.embeds).label).toBe(advanced.linkPreviews[0])
    expect(target(SETTING_IDS.appearance.readingWidth).label).toBe(advanced.readingWidth[0])
  })

  it('finds composer autopredict by its ghost-text names', () => {
    for (const query of ['autopredict', 'autocomplete', 'ghost text', 'predict', 'typeahead']) {
      expect(matchedIds(query), query).toContain(SETTING_IDS.appearance.composerAutopredict)
    }
  })

  it('names the overview text size the way the overview does', () => {
    expect(target(SETTING_IDS.appearance.chatTextScale).label).toBe(appearanceOverviewCopy('en').size)
  })

  it('drops removed appearance rows from search', () => {
    const allIds = settingSearchTargets(TRANSLATIONS.en, true, 'en').map(row => row.id)

    expect(allIds).not.toContain('appearance.simplified-agents')
    expect(allIds).not.toContain('appearance.interface-mode')
    expect(allIds).not.toContain('appearance.sidebar-style')
    expect(allIds).not.toContain('appearance.artwork')
    expect(allIds).not.toContain('appearance.translucency')
    expect(allIds).not.toContain('appearance.pet')
  })
})

function renderPage(subpage?: string, route = '/settings?tab=config:appearance') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <AppearanceSettings subpage={subpage} />
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

const byId = (id: string) => window.document.getElementById(settingElementId(id))

describe('Appearance deep-link anchors', () => {
  beforeEach(() => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  })

  it('anchors reading width on the row that draws it', () => {
    renderPage('window-layout')

    const row = byId(SETTING_IDS.appearance.readingWidth)

    expect(row).not.toBeNull()
    expect(row?.textContent).toContain('Reading width')
  })

  it('anchors composer autopredict on chat-display page', () => {
    renderPage('chat-display')

    const row = byId(SETTING_IDS.appearance.composerAutopredict)

    expect(row).not.toBeNull()
    expect(row?.textContent).toContain(TRANSLATIONS.en.settings.appearance.composerAutopredictTitle)
  })

  it('lands a deep link on the reading-width row on overview', async () => {
    renderPage('general', '/settings?tab=config:appearance&page=general&setting=appearance.reading-width')

    await waitFor(() => expect(byId(SETTING_IDS.appearance.readingWidth)).not.toBeNull())
  })
})

describe('gateway autostart search availability', () => {
  const originalDesktop = window.hermesDesktop
  const searchIds = (portal: boolean) => settingSearchTargets(TRANSLATIONS.en, portal, 'en').map(target => target.id)

  afterEach(() => {
    window.hermesDesktop = originalDesktop
    $connection.set(null)
  })

  it('offers the startup hit only to a native window on the local gateway', () => {
    window.hermesDesktop = {
      ...originalDesktop,
      gatewayService: { get: vi.fn(), set: vi.fn(), onChanged: vi.fn(() => () => undefined) }
    }

    $connection.set({ connectionId: 'local', mode: 'local' } as never)
    expect(searchIds(false)).toContain(SETTING_IDS.gateway.gatewayAutostart)
    expect(searchIds(true)).toContain(SETTING_IDS.system.gatewayAutostart)

    for (const mode of ['remote', 'ssh', 'cloud']) {
      $connection.set({ connectionId: mode, mode } as never)
      expect(searchIds(false)).not.toContain(SETTING_IDS.gateway.gatewayAutostart)
      expect(searchIds(true)).not.toContain(SETTING_IDS.system.gatewayAutostart)
    }

    $connection.set(null)
    expect(searchIds(false)).not.toContain(SETTING_IDS.gateway.gatewayAutostart)
  })
})
