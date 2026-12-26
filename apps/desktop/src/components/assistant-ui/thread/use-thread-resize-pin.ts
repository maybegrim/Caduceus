import { type RefObject, useEffect } from 'react'
import type { StickToBottomInstance, StickToBottomState } from 'use-stick-to-bottom'

import {
  readThreadScrollResizeMetrics,
  shouldReapplyFrozenThreadScrollOffset,
  THREAD_SCROLL_BOTTOM,
  THREAD_SCROLL_STICKY_THRESHOLD_PX,
  type ThreadScrollRestoreResizeMetrics,
  type ThreadScrollState,
  threadScrollStateFromMetrics,
  threadScrollTargetTop
} from '@/store/thread-scroll'

import type { ReaderHold } from './use-reader-hold'

interface ResizePinContext {
  isSelecting: (el: HTMLElement) => boolean
  running?: boolean
  settledLive: boolean
}

/**
 * Whether a thread resize re-pins a view that sat at the bottom the frame
 * before it. Two triggers:
 * - Transcript growth while a run streams. A composer-only resize (every
 *   keystroke) grows the clearance spacer, not the rows, so it is not growth.
 * - The viewport box shrinking under a possibly still transcript, running or
 *   idle. Portal ends the scroller against the measured dock, so a status row
 *   appearing or expanding takes height from the viewport without touching
 *   scrollHeight; the browser keeps scrollTop and the last turn ends up under
 *   the new row. A hidden pane (0px) is not a shrink, and an unsettled restore
 *   or a historical window (`settledLive` false) owns its own position.
 * The pre-resize metrics hold the reader's position, so a reader who scrolled
 * up is never yanked back (#108941). An open inline edit holds the viewport
 * (beginEditHold), and a live text selection is never scrolled out from under.
 */
export function resizeShouldPinBottom(
  el: HTMLElement,
  previous: ThreadScrollRestoreResizeMetrics,
  next: ThreadScrollRestoreResizeMetrics,
  { isSelecting, settledLive }: ResizePinContext
): boolean {
  const grew =
    settledLive && shouldReapplyFrozenThreadScrollOffset(THREAD_SCROLL_BOTTOM, true, previous, next)

  const shrank =
    settledLive && previous.clientHeight > 0 && next.clientHeight > 0 && next.clientHeight < previous.clientHeight

  return (
    (grew || shrank) &&
    !el.hasAttribute('data-editing') &&
    threadScrollStateFromMetrics({ ...previous, scrollTop: el.scrollTop }).kind === 'bottom' &&
    !isSelecting(el)
  )
}

/**
 * Whether a viewport-height growth (e.g. a Portal status row disappearing or
 * the window growing taller) caused the browser to clamp `scrollTop` downward
 * while the thread was genuinely parked at the bottom.
 *
 * `use-stick-to-bottom` only observes `contentRef`, not the scroll container
 * (`scrollRef`), so a viewport-only grow leaves `state.resizeDifference === 0`
 * and its `scroll` listener misreads the browser's downward `scrollTop` clamp
 * as a user scroll-up (`escapedFromLock = true, isAtBottom = false`).
 *
 * Checks `stickState.isAtBottom` (not `!escapedFromLock`): `scrollToBottom()`
 * after restore settle re-enables `isAtBottom` without clearing the prior
 * `escapedFromLock` flag, whereas any genuine scroll-up clears `isAtBottom`.
 *
 * Never fires for a scrolled-up reader (`liveScrollState.kind !== 'bottom'` or
 * `!stickState.isAtBottom`), a hidden-pane reveal (`previous.clientHeight === 0`),
 * an unsettled restore, a historical window, an open inline edit, or an active
 * text selection.
 */
export function shouldAbsorbViewportGrowClamp(
  el: HTMLElement,
  previous: ThreadScrollRestoreResizeMetrics,
  next: ThreadScrollRestoreResizeMetrics,
  {
    isSelecting,
    liveScrollState,
    settledLive,
    stickState
  }: {
    isSelecting: (el: HTMLElement) => boolean
    liveScrollState: ThreadScrollState
    settledLive: boolean
    stickState: StickToBottomState
  }
): boolean {
  return (
    settledLive &&
    previous.clientHeight > 0 &&
    next.clientHeight > previous.clientHeight &&
    liveScrollState.kind === 'bottom' &&
    stickState.isAtBottom &&
    !el.hasAttribute('data-editing') &&
    !isSelecting(el) &&
    threadScrollStateFromMetrics({ ...next, scrollTop: el.scrollTop }).kind === 'bottom'
  )
}

export function shouldAbsorbBottomClamp(
  el: HTMLElement,
  previous: ThreadScrollRestoreResizeMetrics,
  next: ThreadScrollRestoreResizeMetrics,
  {
    isSelecting,
    jumping = false,
    liveScrollState,
    settledLive,
    stickState
  }: {
    isSelecting: (el: HTMLElement) => boolean
    jumping?: boolean
    liveScrollState: ThreadScrollState
    settledLive: boolean
    stickState: StickToBottomState
  }
): boolean {
  const previousMaxTop = Math.max(0, previous.scrollHeight - previous.clientHeight)
  const nextMaxTop = Math.max(0, next.scrollHeight - next.clientHeight)

  if (
    !settledLive ||
    previous.clientHeight <= 0 ||
    next.clientHeight <= 0 ||
    nextMaxTop >= previousMaxTop ||
    el.hasAttribute('data-editing') ||
    isSelecting(el)
  ) {
    return false
  }

  return (
    jumping ||
    (liveScrollState.kind === 'bottom' &&
      stickState.isAtBottom &&
      threadScrollStateFromMetrics({ ...next, scrollTop: el.scrollTop }).kind === 'bottom')
  )
}

export interface UseThreadResizePinOptions {
  alwaysFollowRef?: RefObject<boolean>
  clearanceRef: RefObject<HTMLDivElement | null>
  hold: ReaderHold
  isHistorical: boolean
  isRunningRef: RefObject<boolean>
  isSelecting: (el: HTMLElement) => boolean
  liveScrollStateRef: RefObject<ThreadScrollState>
  loadSettledRef: RefObject<boolean>
  onEscapeBottom?: () => void
  onRelockBottom?: () => void
  paneVisible: boolean
  smoothJumpRef?: RefObject<number>
  stick: Pick<StickToBottomInstance, 'contentRef' | 'scrollRef' | 'scrollToBottom' | 'state'>
}

/**
 * Tracks the live thread viewport's scroll state across content and viewport
 * resizes:
 * - Synchronously re-pins the bottom before paint when streaming content grows
 *   (#118482) or when Portal's viewport shrinks for a status row (HADESK-426).
 * - Preserves `use-stick-to-bottom`'s bottom lock when the viewport grows back
 *   and the browser clamps `scrollTop` downward (both RO-before-scroll and
 *   scroll-before-RO event orders).
 * - Keeps `previousResizeMetrics` intact when the queued `scroll` event from
 *   our own synchronous pin fires after newer DOM content already grew
 *   `scrollHeight` before the same frame's `ResizeObserver` runs.
 */
export function useThreadResizePin({
  alwaysFollowRef,
  clearanceRef,
  hold,
  isHistorical,
  isRunningRef,
  isSelecting,
  liveScrollStateRef,
  loadSettledRef,
  onEscapeBottom,
  onRelockBottom,
  paneVisible,
  smoothJumpRef,
  stick
}: UseThreadResizePinOptions): void {
  const { contentRef, scrollRef, scrollToBottom, state: stickState } = stick
  // eslint-disable-next-line hermes-desktop/no-atom-mirrored-ref -- DOM-event cache (scroll/ResizeObserver callbacks), not an atom mirror
  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current

    if (!el || !content || !paneVisible) {
      return
    }

    const resizeMetrics = () => readThreadScrollResizeMetrics(el, clearanceRef.current)

    // ponytail: previous-metrics precision is load-bearing — the predicate must
    // see the frame BEFORE the growth, so a scroll event (which also writes it)
    // can't leave a stale gap that makes a mid-stream resize look like growth.
    let previousResizeMetrics = resizeMetrics()

    // Exact scrollTop written by `onResize` below, awaiting its queued browser
    // `scroll` event.
    let ownPinnedScrollTop: number | null = null
    let pendingGrowDelta: number | null = null
    let pendingGrowTimer: number | null = null

    const clearPendingGrow = () => {
      if (pendingGrowTimer !== null) {
        window.clearTimeout(pendingGrowTimer)
        pendingGrowTimer = null
      }

      if (pendingGrowDelta !== null && stickState.resizeDifference === pendingGrowDelta) {
        stickState.resizeDifference = 0
      }

      pendingGrowDelta = null
    }

    const absorbScrollBeforeResize = (delta: number) => {
      if (stickState.resizeDifference !== 0 && stickState.resizeDifference !== pendingGrowDelta) {
        return
      }

      clearPendingGrow()
      stickState.resizeDifference = delta
      pendingGrowDelta = delta
      // FIFO timer order ensures use-stick-to-bottom's handleScroll
      // setTimeout(..., 1) (queued earlier in this same scroll dispatch) runs
      // first, sees non-zero resizeDifference, and returns without escaping.
      pendingGrowTimer = window.setTimeout(() => {
        pendingGrowTimer = null

        if (stickState.resizeDifference === delta) {
          stickState.resizeDifference = 0
        }

        pendingGrowDelta = null
      }, 1)
    }

    let lastTop = el.scrollTop
    let heldByDraft = false
    let draftBaseClearance = 0
    const isJumping = () => (smoothJumpRef?.current ?? 0) > 0
    const isAlwaysFollowing = () => Boolean(alwaysFollowRef?.current)

    const update = () => {
      const nextResizeMetrics = resizeMetrics()

      if (!hold.active) {
        heldByDraft = false
      }

      const top = el.scrollTop
      const atEnd = nextResizeMetrics.scrollHeight - nextResizeMetrics.clientHeight - top <= 1
      const previousMaxTop = Math.max(0, previousResizeMetrics.scrollHeight - previousResizeMetrics.clientHeight)
      const nextMaxTop = Math.max(0, nextResizeMetrics.scrollHeight - nextResizeMetrics.clientHeight)
      // A one-pixel drop in the same event as a content resize is the browser
      // rounding the pinned scrollTop while rows grow, not a reader leaving the
      // end. Holding on it froze follow for the rest of the chat. Any real
      // scroll-up, however small, still holds.
      const layoutRounding =
        lastTop - top <= 1 &&
        (nextResizeMetrics.scrollHeight !== previousResizeMetrics.scrollHeight ||
          nextResizeMetrics.clientHeight !== previousResizeMetrics.clientHeight)
      const maxTopClamp =
        !hold.active &&
        liveScrollStateRef.current.kind === 'bottom' &&
        nextMaxTop < previousMaxTop &&
        lastTop - top <= previousMaxTop - nextMaxTop + 2
      if (loadSettledRef.current && !isHistorical && !el.hasAttribute('data-editing')) {
        if (top < lastTop && !atEnd && !layoutRounding && !maxTopClamp && !isJumping()) {
          heldByDraft = false
          hold.set(true)
          onEscapeBottom?.()
        } else if (hold.active && atEnd && top > lastTop) {
          heldByDraft = false
          hold.set(false)
          onRelockBottom?.()
          void scrollToBottom('instant')
        }
      }
      lastTop = top

      const isStaleOwnPin =
        ownPinnedScrollTop !== null &&
        nextResizeMetrics.clientHeight === previousResizeMetrics.clientHeight &&
        (el.scrollTop === ownPinnedScrollTop ||
          (nextResizeMetrics.scrollHeight > previousResizeMetrics.scrollHeight &&
            el.scrollTop === ownPinnedScrollTop - 1))

      ownPinnedScrollTop = null

      if (isStaleOwnPin) {
        return
      }

      // Order B: browser fired the clamped `scroll` event BEFORE ResizeObserver
      // when the viewport grew back or content shrank (e.g. TurnWorkFold collapse).
      if (
        shouldAbsorbBottomClamp(el, previousResizeMetrics, nextResizeMetrics, {
          isSelecting,
          jumping: isJumping(),
          liveScrollState: liveScrollStateRef.current,
          settledLive: loadSettledRef.current && !isHistorical,
          stickState
        })
      ) {
        absorbScrollBeforeResize(-(previousMaxTop - nextMaxTop))
      }

      previousResizeMetrics = nextResizeMetrics
      liveScrollStateRef.current = isJumping()
        ? THREAD_SCROLL_BOTTOM
        : threadScrollStateFromMetrics(el, hold.active ? 1 : undefined)
    }

    const onResize = () => {
      const nextResizeMetrics = resizeMetrics()
      const settledLive = loadSettledRef.current && !isHistorical

      if (!hold.active) {
        heldByDraft = false
      }

      if (isAlwaysFollowing() && settledLive && !el.hasAttribute('data-editing') && !isSelecting(el)) {
        const grew = shouldReapplyFrozenThreadScrollOffset(
          THREAD_SCROLL_BOTTOM,
          true,
          previousResizeMetrics,
          nextResizeMetrics
        )
        const shrank =
          previousResizeMetrics.clientHeight > 0 &&
          nextResizeMetrics.clientHeight > 0 &&
          nextResizeMetrics.clientHeight < previousResizeMetrics.clientHeight

        if (grew || shrank) {
          heldByDraft = false
          hold.set(false)
          liveScrollStateRef.current = THREAD_SCROLL_BOTTOM

          if (!isJumping()) {
            const beforeWrite = el.scrollTop
            el.scrollTop = threadScrollTargetTop(THREAD_SCROLL_BOTTOM, nextResizeMetrics)

            if (el.scrollTop !== beforeWrite) {
              ownPinnedScrollTop = el.scrollTop
            }

            if (!stickState.isAtBottom) {
              void scrollToBottom('instant')
            }
          }

          previousResizeMetrics = nextResizeMetrics

          return
        }
      }

      // Order A: ResizeObserver fired BEFORE the browser's clamped `scroll`
      // event when the viewport grew back or content shrank (e.g. TurnWorkFold
      // collapse). Tell use-stick-to-bottom to ignore this exact downward clamp
      // so its delayed handleScroll does not escape.
      if (
        shouldAbsorbBottomClamp(el, previousResizeMetrics, nextResizeMetrics, {
          isSelecting,
          jumping: isJumping(),
          liveScrollState: liveScrollStateRef.current,
          settledLive,
          stickState
        }) &&
        stickState.lastScrollTop !== undefined &&
        el.scrollTop < stickState.lastScrollTop
      ) {
        stickState.ignoreScrollToTop = el.scrollTop
        stickState.lastScrollTop = el.scrollTop
        ownPinnedScrollTop = null
      }

      // A draft-only clearance hold releases as soon as real transcript rows grow.
      if (
        heldByDraft &&
        hold.active &&
        settledLive &&
        !isJumping() &&
        !el.hasAttribute('data-editing') &&
        !isSelecting(el) &&
        shouldReapplyFrozenThreadScrollOffset(THREAD_SCROLL_BOTTOM, true, previousResizeMetrics, nextResizeMetrics)
      ) {
        heldByDraft = false
        hold.set(false)
        liveScrollStateRef.current = THREAD_SCROLL_BOTTOM
        onRelockBottom?.()
      }

      // Extra space under the last row belongs to the draft, not the
      // transcript. Keep the reading line still until the user catches up
      // or the draft collapses back to the end.
      if (
        settledLive &&
        !isJumping() &&
        !isAlwaysFollowing() &&
        nextResizeMetrics.clearanceHeight !== previousResizeMetrics.clearanceHeight
      ) {
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop
        const previousGap = Math.max(0, previousResizeMetrics.scrollHeight - previousResizeMetrics.clientHeight - el.scrollTop)

        if (gap > 1 && nextResizeMetrics.clearanceHeight > previousResizeMetrics.clearanceHeight) {
          if (!hold.active) {
            if (previousGap <= THREAD_SCROLL_STICKY_THRESHOLD_PX) {
              heldByDraft = true
              draftBaseClearance = previousResizeMetrics.clearanceHeight
            } else {
              heldByDraft = false
            }

            hold.set(true)
          }
        } else if (hold.active && (gap <= 1 || (heldByDraft && nextResizeMetrics.clearanceHeight <= draftBaseClearance + 1))) {
          heldByDraft = false
          hold.set(false)
          onRelockBottom?.()
          const beforeWrite = el.scrollTop
          el.scrollTop = threadScrollTargetTop(THREAD_SCROLL_BOTTOM, nextResizeMetrics)

          if (el.scrollTop !== beforeWrite) {
            ownPinnedScrollTop = el.scrollTop
          }

          void scrollToBottom('instant')
        }
      }

      const previousMaxTop = Math.max(0, previousResizeMetrics.scrollHeight - previousResizeMetrics.clientHeight)
      const nextMaxTop = Math.max(0, nextResizeMetrics.scrollHeight - nextResizeMetrics.clientHeight)

      if (
        !hold.active &&
        !isJumping() &&
        liveScrollStateRef.current.kind === 'bottom' &&
        settledLive &&
        !el.hasAttribute('data-editing') &&
        !isSelecting(el) &&
        nextMaxTop < previousMaxTop &&
        el.scrollTop < nextMaxTop &&
        threadScrollStateFromMetrics({ ...previousResizeMetrics, scrollTop: el.scrollTop }).kind === 'bottom'
      ) {
        const beforeWrite = el.scrollTop
        el.scrollTop = nextMaxTop

        if (el.scrollTop !== beforeWrite) {
          ownPinnedScrollTop = el.scrollTop
        }
      }

      // Same transcript-only metric as the restore loop (resizeShouldPinBottom);
      // use-stick-to-bottom stays the single scroll owner otherwise. A reader
      // who scrolled up is never pinned: after a prepend lands them at their
      // offset, this callback can run before that write's scroll event, and
      // the new scrollTop against the old height reads as "at the bottom".
      if (
        !hold.active &&
        !isJumping() &&
        liveScrollStateRef.current.kind === 'bottom' &&
        resizeShouldPinBottom(el, previousResizeMetrics, nextResizeMetrics, {
          isSelecting,
          running: isRunningRef.current,
          settledLive
        })
      ) {
        const beforeWrite = el.scrollTop
        el.scrollTop = threadScrollTargetTop(THREAD_SCROLL_BOTTOM, nextResizeMetrics)

        if (el.scrollTop !== beforeWrite) {
          ownPinnedScrollTop = el.scrollTop
        }

        if (!stickState.isAtBottom) {
          void scrollToBottom('instant')
        }
      }

      previousResizeMetrics = nextResizeMetrics
      liveScrollStateRef.current = isJumping()
        ? THREAD_SCROLL_BOTTOM
        : threadScrollStateFromMetrics(el, hold.active ? 1 : undefined)
    }

    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(onResize)
    observer.observe(content)
    observer.observe(el)

    return () => {
      clearPendingGrow()
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [
    alwaysFollowRef,
    clearanceRef,
    contentRef,
    hold,
    isHistorical,
    isRunningRef,
    isSelecting,
    liveScrollStateRef,
    loadSettledRef,
    onEscapeBottom,
    onRelockBottom,
    paneVisible,
    scrollRef,
    scrollToBottom,
    smoothJumpRef,
    stickState
  ])
}
