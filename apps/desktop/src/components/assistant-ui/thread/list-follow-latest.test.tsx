import { AssistantRuntimeProvider, type ThreadMessage, useExternalStoreRuntime } from '@assistant-ui/react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { rescopeConnectionScopedStores } from '@/lib/connection-scoped'
import { resetCaduceusChatFollow, setCaduceusChatFollow } from '@/store/caduceus-chat-follow'
import { setActiveProfile } from '@/store/profile'
import {
  getThreadScrollPosition,
  requestScrollToBottom,
  saveThreadScrollPosition,
  threadScrollStorageKey
} from '@/store/thread-scroll'

import { stubThreadEnvironment, stubThreadViewportSize } from '../test-utils'

import { Thread } from '.'

const observers = new Set<TestResizeObserver>()

class TestResizeObserver {
  private readonly callback: ResizeObserverCallback
  readonly targets = new Set<Element>()

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    observers.add(this)
  }

  disconnect() {
    observers.delete(this)
  }

  fire(target = [...this.targets][0], height = 1) {
    this.callback(
      [
        {
          borderBoxSize: [],
          contentBoxSize: [],
          contentRect: {
            bottom: height,
            height,
            left: 0,
            right: 1,
            toJSON: () => ({}),
            top: 0,
            width: 1,
            x: 0,
            y: 0
          } as DOMRect,
          devicePixelContentBoxSize: [],
          target
        } as ResizeObserverEntry
      ],
      this as unknown as ResizeObserver
    )
  }

  observe(target: Element) {
    this.targets.add(target)
  }

  unobserve(target: Element) {
    this.targets.delete(target)
  }
}

stubThreadEnvironment()
vi.stubGlobal('ResizeObserver', TestResizeObserver)
stubThreadViewportSize()

const SCROLL_H = 5000
const CLIENT_H = 600
const VIEWPORT_SLOT = 'aui_thread-viewport'
const CLEARANCE_SLOT = 'aui_composer-clearance'

let viewportScrollHeight = SCROLL_H
let viewportClientHeight = CLIENT_H
let clearanceHeight = 120

Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
  configurable: true,
  get() {
    return viewportScrollHeight
  }
})
Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
  configurable: true,
  get() {
    if (this.getAttribute?.('data-slot') === CLEARANCE_SLOT) {
      return clearanceHeight
    }

    return viewportClientHeight
  }
})

beforeEach(() => {
  viewportScrollHeight = SCROLL_H
  viewportClientHeight = CLIENT_H
  clearanceHeight = 120
  observers.clear()
  window.localStorage.clear()
  setActiveProfile('default')
  rescopeConnectionScopedStores(null)
  resetCaduceusChatFollow()
  window.getSelection()?.removeAllRanges()
})

afterEach(() => {
  resetCaduceusChatFollow()
  window.getSelection()?.removeAllRanges()
})

function viewportEl(container: HTMLElement): HTMLElement {
  const el = container.querySelector(`[data-slot="${VIEWPORT_SLOT}"]`) as HTMLElement | null
  expect(el).toBeTruthy()

  return el!
}

function contentEl(container: HTMLElement): HTMLElement {
  const el = container.querySelector('[data-slot="aui_thread-content"]') as HTMLElement | null
  expect(el).toBeTruthy()

  return el!
}

function fireResizeOf(target: Element, height = 1) {
  act(() => {
    for (const observer of [...observers]) {
      if (observer.targets.has(target)) {
        observer.fire(target, height)
      }
    }
  })
}

async function settleScroll(ticks = 5, delayMs = 0) {
  await act(async () => {
    for (let tick = 0; tick < ticks; tick += 1) {
      await new Promise<void>(resolve => window.setTimeout(resolve, delayMs))
    }
  })
}

const createdAt = new Date('2026-08-01T00:00:00.000Z')

function sessionMessages(key: string, turns = 1): ThreadMessage[] {
  return Array.from({ length: turns }, (_, index) => [
    {
      id: `u-${key}-${index}`,
      role: 'user',
      content: [{ type: 'text', text: `message ${index} in ${key}` }],
      attachments: [],
      createdAt,
      metadata: { custom: {} }
    } as ThreadMessage,
    {
      id: `a-${key}-${index}`,
      role: 'assistant',
      content: [{ type: 'text', text: `response ${index} in ${key}` }],
      status: { type: 'complete', reason: 'stop' },
      createdAt,
      metadata: { unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [], custom: {} }
    } as ThreadMessage
  ]).flat()
}

function ScrollHarness({
  clampToComposer = false,
  isRunning = false,
  messages,
  scrollProfile,
  sessionId = null,
  sessionKey
}: {
  clampToComposer?: boolean
  isRunning?: boolean
  messages: ThreadMessage[]
  scrollProfile?: string
  sessionId?: string | null
  sessionKey: string | null
}) {
  const runtime = useExternalStoreRuntime<ThreadMessage>({
    isRunning,
    messages,
    onNew: async () => {}
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread
        clampToComposer={clampToComposer}
        scrollProfile={scrollProfile}
        sessionId={sessionId}
        sessionKey={sessionKey}
      />
    </AssistantRuntimeProvider>
  )
}

describe('chat follow-latest and scroll-to-bottom fixes', () => {
  it('scrolls to bottom on forced jump even when transcript text is selected', async () => {
    saveThreadScrollPosition('forced-select', { fromBottom: 900, kind: 'offset' })
    const { container } = render(
      <ScrollHarness messages={sessionMessages('forced-select')} sessionId="sess-force" sessionKey="forced-select" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const readingTop = SCROLL_H - CLIENT_H - 900
    expect(vp.scrollTop).toBe(readingTop)

    const selection = window.getSelection()!
    const range = window.document.createRange()
    range.selectNodeContents(vp)
    selection.removeAllRanges()
    selection.addRange(range)

    // Unforced request still respects active text selection.
    act(() => requestScrollToBottom('sess-force'))
    await settleScroll(5)
    expect(vp.scrollTop).toBe(readingTop)

    // Explicit jump button click ({ force: true }) clears selection and pins to bottom.
    window.document.documentElement.setAttribute('data-renderer-animations-paused', 'true')
    try {
      act(() => requestScrollToBottom('sess-force', { force: true }))
      await settleScroll(10)
      expect(vp.scrollTop).toBeGreaterThanOrEqual(SCROLL_H - CLIENT_H - 1)
      expect(selection.isCollapsed).toBe(true)
    } finally {
      window.document.documentElement.removeAttribute('data-renderer-animations-paused')
    }
  })

  it('does not abort a smooth jump when content shrinks or clearance grows mid-flight', async () => {
    saveThreadScrollPosition('smooth-shrink', { fromBottom: 900, kind: 'offset' })
    const { container } = render(
      <ScrollHarness clampToComposer isRunning messages={sessionMessages('smooth-shrink')} sessionKey="smooth-shrink" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const content = contentEl(container)
    const readingTop = vp.scrollTop

    act(() => requestScrollToBottom())
    await settleScroll(6)
    const midJump = vp.scrollTop
    expect(midJump).toBeGreaterThan(readingTop)

    // Simulate a thinking/tool block collapsing + clearance growing mid-jump.
    viewportScrollHeight -= 120
    vp.scrollTop = Math.max(0, midJump - 80)
    clearanceHeight = 200
    act(() => {
      vp.dispatchEvent(new Event('scroll'))
    })
    fireResizeOf(content, viewportScrollHeight)

    // Jump should stay un-held and finish locked at the bottom.
    viewportScrollHeight += 400
    fireResizeOf(content, viewportScrollHeight)
    await settleScroll(40, 20)
    expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 2)
  })

  it('releases a draft-clearance hold when sending collapses clearance while appending a message', async () => {
    const { container } = render(
      <ScrollHarness clampToComposer isRunning messages={sessionMessages('draft-send')} sessionKey="draft-send" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const content = contentEl(container)
    expect(vp.scrollTop).toBe(SCROLL_H - CLIENT_H)

    // Typing a multi-line draft grows the clearance spacer while parked at bottom.
    viewportScrollHeight = SCROLL_H + 80
    viewportClientHeight = CLIENT_H - 80
    clearanceHeight = 200
    fireResizeOf(content, viewportScrollHeight)

    // Submitting shrinks clearance back down AND appends a new message (+160px) in the same frame.
    clearanceHeight = 120
    viewportClientHeight = CLIENT_H
    viewportScrollHeight = SCROLL_H + 160
    fireResizeOf(content, viewportScrollHeight)
    await settleScroll(10)

    expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
    expect(vp.getAttribute('data-following')).toBe('true')
  })

  it('keeps following when content shrinks and clamps scrollTop downward while at bottom', async () => {
    const { container } = render(
      <ScrollHarness isRunning messages={sessionMessages('shrink-follow')} sessionKey="shrink-follow" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const content = contentEl(container)
    expect(vp.scrollTop).toBe(SCROLL_H - CLIENT_H)

    // Tool/thinking collapse shrinks maxScrollTop and clamps scrollTop downward.
    viewportScrollHeight = SCROLL_H - 300
    vp.scrollTop = viewportScrollHeight - CLIENT_H
    act(() => {
      vp.dispatchEvent(new Event('scroll'))
    })
    fireResizeOf(content, viewportScrollHeight)
    await settleScroll(5)

    // Streaming continues growing content — viewport must still follow!
    viewportScrollHeight += 400
    fireResizeOf(content, viewportScrollHeight)
    await settleScroll(5)

    expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
    expect(vp.getAttribute('data-following')).toBe('true')
  })

  it('alwaysFollowLatest snaps scrolled-up view on new messages and opens switched sessions at bottom', async () => {
    setCaduceusChatFollow({ alwaysFollowLatest: true })
    saveThreadScrollPosition('always-a', { fromBottom: 800, kind: 'offset' })

    const { container, rerender } = render(
      <ScrollHarness messages={sessionMessages('always-a', 1)} sessionId="sess-always" sessionKey="always-a" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)

    // Ignores saved offset when alwaysFollowLatest is enabled.
    expect(vp.scrollTop).toBeGreaterThanOrEqual(SCROLL_H - CLIENT_H - 1)

    // Even after scrolling up, a new incoming message snaps back to the bottom.
    act(() => {
      vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -400 }))
      vp.scrollTop = SCROLL_H - CLIENT_H - 900
      vp.dispatchEvent(new Event('scroll'))
    })
    await settleScroll(5)
    expect(vp.scrollTop).toBe(SCROLL_H - CLIENT_H - 900)

    viewportScrollHeight = SCROLL_H + 300
    rerender(
      <ScrollHarness messages={sessionMessages('always-a', 2)} sessionId="sess-always" sessionKey="always-a" />
    )
    await settleScroll(10)

    expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
  })

  it('stays pinned at bottom after jumping during streaming when the turn completes and folds tool rows', async () => {
    saveThreadScrollPosition('turn-end-jump', { fromBottom: 1200, kind: 'offset' })

    const { container, rerender } = render(
      <ScrollHarness
        isRunning
        messages={sessionMessages('turn-end-jump', 1)}
        sessionId="sess-turn-end"
        sessionKey="turn-end-jump"
      />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const content = contentEl(container)
    expect(vp.scrollTop).toBe(SCROLL_H - CLIENT_H - 1200)

    // Press Jump-to-Bottom while streaming.
    window.document.documentElement.setAttribute('data-renderer-animations-paused', 'true')
    try {
      act(() => requestScrollToBottom('sess-turn-end', { force: true }))
      await settleScroll(10)
      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)

      // Streaming grows the transcript.
      viewportScrollHeight = SCROLL_H + 800
      fireResizeOf(content, viewportScrollHeight)
      await settleScroll(5)
      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)

      // Turn completes: isRunning flips true -> false, structuralSignature changes,
      // and TurnWorkFold collapses intermediate tool rows (shrinking scrollHeight).
      viewportScrollHeight = SCROLL_H + 200
      vp.scrollTop = viewportScrollHeight - CLIENT_H
      rerender(
        <ScrollHarness
          isRunning={false}
          messages={sessionMessages('turn-end-jump', 2)}
          sessionId="sess-turn-end"
          sessionKey="turn-end-jump"
        />
      )
      fireResizeOf(content, viewportScrollHeight)
      await settleScroll(10)

      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
      expect(vp.getAttribute('data-following')).toBe('true')
      expect(getThreadScrollPosition('turn-end-jump')).toEqual({ kind: 'bottom' })
    } finally {
      window.document.documentElement.removeAttribute('data-renderer-animations-paused')
    }
  })

  it('stays at bottom when scrollProfile and sessionKey resolve on turn completion after jumping', async () => {
    const initialKey = threadScrollStorageKey('default')
    const botKey = threadScrollStorageKey('bot-a')
    saveThreadScrollPosition('rt-1', { fromBottom: 1100, kind: 'offset' }, initialKey)
    saveThreadScrollPosition('stored-1', { fromBottom: 1100, kind: 'offset' }, botKey)

    const { container, rerender } = render(
      <ScrollHarness isRunning messages={sessionMessages('stored-1', 1)} sessionId="rt-1" sessionKey="rt-1" />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    expect(vp.scrollTop).toBe(SCROLL_H - CLIENT_H - 1100)

    window.document.documentElement.setAttribute('data-renderer-animations-paused', 'true')
    try {
      act(() => requestScrollToBottom('rt-1', { force: true }))
      await settleScroll(10)
      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)

      // Turn completes and resolves final scrollProfile + stored sessionKey for the same runtime sessionId.
      rerender(
        <ScrollHarness
          isRunning={false}
          messages={sessionMessages('stored-1', 2)}
          scrollProfile="bot-a"
          sessionId="rt-1"
          sessionKey="stored-1"
        />
      )
      await settleScroll(10)

      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
      expect(getThreadScrollPosition('stored-1', botKey)).toEqual({ kind: 'bottom' })
    } finally {
      window.document.documentElement.removeAttribute('data-renderer-animations-paused')
    }
  })

  it('releases draft clearance hold and follows when transcript grows and turn finishes', async () => {
    const { container, rerender } = render(
      <ScrollHarness
        clampToComposer
        isRunning
        messages={sessionMessages('clearance-release', 1)}
        sessionId="sess-clearance"
        sessionKey="clearance-release"
      />
    )
    await settleScroll(10)
    const vp = viewportEl(container)
    const content = contentEl(container)
    const initialBottom = vp.scrollTop
    expect(initialBottom).toBe(SCROLL_H - CLIENT_H)

    // Draft / overlay clearance grows while transcript height stays unchanged — viewport holds still.
    clearanceHeight = 200
    viewportScrollHeight = SCROLL_H + 80
    fireResizeOf(content, viewportScrollHeight)
    await settleScroll(5)
    expect(vp.scrollTop).toBe(initialBottom)

    // Real transcript grows while turn finishes — draft hold releases and pins to new bottom.
    viewportScrollHeight = SCROLL_H + 580
    fireResizeOf(content, viewportScrollHeight)
    rerender(
      <ScrollHarness
        clampToComposer
        isRunning={false}
        messages={sessionMessages('clearance-release', 2)}
        sessionId="sess-clearance"
        sessionKey="clearance-release"
      />
    )
    await settleScroll(10)

    expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)
    expect(vp.getAttribute('data-following')).toBe('true')
  })

  it('respects explicit user scroll-up after jumping when the turn completes', async () => {
    saveThreadScrollPosition('user-scroll-up', { fromBottom: 1000, kind: 'offset' })

    const { container, rerender } = render(
      <ScrollHarness
        isRunning
        messages={sessionMessages('user-scroll-up', 1)}
        sessionId="sess-scroll-up"
        sessionKey="user-scroll-up"
      />
    )
    await settleScroll(10)
    const vp = viewportEl(container)

    window.document.documentElement.setAttribute('data-renderer-animations-paused', 'true')
    try {
      act(() => requestScrollToBottom('sess-scroll-up', { force: true }))
      await settleScroll(10)
      expect(vp.scrollTop).toBeGreaterThanOrEqual(viewportScrollHeight - CLIENT_H - 1)

      // User explicitly scrolls back up while the bot is still responding.
      const readerTop = viewportScrollHeight - CLIENT_H - 800
      act(() => {
        vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -300 }))
        vp.scrollTop = readerTop
        vp.dispatchEvent(new Event('scroll'))
      })
      await settleScroll(5)
      expect(vp.scrollTop).toBe(readerTop)

      // Turn completes — reader stays parked where they scrolled up.
      rerender(
        <ScrollHarness
          isRunning={false}
          messages={sessionMessages('user-scroll-up', 2)}
          sessionId="sess-scroll-up"
          sessionKey="user-scroll-up"
        />
      )
      await settleScroll(10)

      expect(vp.scrollTop).toBe(readerTop)
      expect(vp.getAttribute('data-following')).toBe('false')
    } finally {
      window.document.documentElement.removeAttribute('data-renderer-animations-paused')
    }
  })
})
