// @vitest-environment jsdom
import { AssistantRuntimeProvider, type ThreadMessage, useAuiState } from '@assistant-ui/react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  stabilizeAssistantRuntimeThreads,
  useIncrementalExternalStoreRuntime
} from './incremental-external-store-runtime'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const EMPTY_REPOSITORY = {
  headId: null,
  messages: [] as { message: ThreadMessage; parentId: string | null }[]
}

function Probe({ tick }: { tick: number }) {
  const runtime = useIncrementalExternalStoreRuntime<ThreadMessage>({
    isRunning: false,
    messageRepository: EMPTY_REPOSITORY,
    onNew: async () => {}
  })

  expect(Object.is(runtime.threads.getState(), runtime.threads.getState())).toBe(true)

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadStateReader tick={tick} />
    </AssistantRuntimeProvider>
  )
}

function ThreadStateReader({ tick }: { tick: number }) {
  const isRunning = useAuiState(state => state.thread.isRunning)

  return <div data-testid="probe">{`${tick}:${String(isRunning)}`}</div>
}

describe('stabilizeAssistantRuntimeThreads', () => {
  it('caches identical snapshots and updates when fields change', () => {
    let mainThreadId = 'thread-1'
    const archivedThreadIds: string[] = []
    const threadIds: string[] = []
    const threadItems: Record<string, unknown> = {}
    const rawThreads = {
      getState: () => ({
        archivedThreadIds,
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        mainThreadId,
        newThreadId: undefined,
        threadIds,
        threadItems
      })
    }
    const fakeRuntime = { threads: rawThreads } as unknown as Parameters<typeof stabilizeAssistantRuntimeThreads>[0]

    stabilizeAssistantRuntimeThreads(fakeRuntime)
    const first = rawThreads.getState()
    const second = rawThreads.getState()

    expect(Object.is(first, second)).toBe(true)

    mainThreadId = 'thread-2'
    const third = rawThreads.getState()

    expect(Object.is(second, third)).toBe(false)
    expect(third.mainThreadId).toBe('thread-2')
  })

  it('mounts AssistantRuntimeProvider across re-renders without getSnapshot loop errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rerender } = render(<Probe tick={1} />)

    expect(screen.getByTestId('probe').textContent).toBe('1:false')

    rerender(<Probe tick={2} />)
    rerender(<Probe tick={3} />)

    expect(screen.getByTestId('probe').textContent).toBe('3:false')

    const snapshotErrors = errorSpy.mock.calls.filter(args =>
      args.some(arg => typeof arg === 'string' && arg.includes('getSnapshot'))
    )

    expect(snapshotErrors).toHaveLength(0)
  })
})
