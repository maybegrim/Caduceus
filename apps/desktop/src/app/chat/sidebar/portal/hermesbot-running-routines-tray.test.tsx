// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { $cronFocusJobId, $cronJobs } from '@/store/cron'
import { $profiles } from '@/store/profile'
import { $cronSessions, $sessions, setConnection } from '@/store/session'
import type { CronJob } from '@/types/cron'
import type { SessionInfo } from '@/types/hermes'

import { HermesBotRunningRoutinesTray } from './hermesbot-running-routines-tray'

const getCronJobsMock = vi.fn<() => Promise<CronJob[]>>()
const cancelCronJobRunMock = vi.fn()
const getCronJobRunsMock = vi.fn()
const openSessionMock = vi.fn()
const openCronRunMock = vi.fn((run: { id: string }, open: (id: string, row: unknown) => void) => open(run.id, run))

vi.mock('@/api/cron', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/cron')>()

  return {
    ...actual,
    cancelCronJobRun: (...args: unknown[]) => cancelCronJobRunMock(...args),
    getCronJobRuns: (...args: unknown[]) => getCronJobRunsMock(...args),
    getCronJobs: (...args: unknown[]) => getCronJobsMock(...(args as []))
  }
})

vi.mock('@/app/open-session', async importOriginal => {
  const actual = await importOriginal<typeof import('@/app/open-session')>()

  return {
    ...actual,
    openSession: (...args: unknown[]) => openSessionMock(...args)
  }
})

vi.mock('@/app/cron/open-cron-run', async importOriginal => {
  const actual = await importOriginal<typeof import('@/app/cron/open-cron-run')>()

  return {
    ...actual,
    openCronRun: (...args: unknown[]) => openCronRunMock(...(args as [any, any]))
  }
})

function LocationProbe() {
  const { pathname } = useLocation()

  return <div data-testid="location-path">{pathname}</div>
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={['/']}>
      {children}
      <LocationProbe />
    </MemoryRouter>
  )
}

function makeRunningJob(id: string, name: string, profile: string, claimedAtIso: string): CronJob {
  return {
    enabled: true,
    id,
    latest_execution: {
      claimed_at: claimedAtIso,
      id: `exec-${id}`,
      status: 'running'
    },
    name,
    profile,
    prompt: name,
    schedule: { expr: '0 * * * *', kind: 'cron' },
    state: 'running'
  } as unknown as CronJob
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-18T12:00:10.000Z'))
  getCronJobsMock.mockReset().mockResolvedValue([])
  cancelCronJobRunMock.mockReset().mockResolvedValue({ ok: true })
  getCronJobRunsMock.mockReset().mockResolvedValue([])
  openSessionMock.mockReset()
  openCronRunMock.mockClear()
  $cronJobs.set([])
  $cronSessions.set([])
  $sessions.set([])
  $cronFocusJobId.set(null)
  $profiles.set([])
  $lastRoster.set([])
  $botMeta.set({})
  setConnection({ connectionId: 'local', mode: 'local', url: 'http://127.0.0.1:19420' } as never)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('HermesBotRunningRoutinesTray', () => {
  it('renders null when zero routines are running', () => {
    const { container } = render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    expect(container.querySelector('[data-slot="hb-running-routines-tray"]')).toBeNull()
  })

  it('renders a single running routine with AgentOrb, bot name, and live ticking elapsed timer', () => {
    const job = makeRunningJob('job-1', 'Daily Digest', 'atlas', '2026-12-18T12:00:06.000Z')
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])
    $botMeta.set({ atlas: { title: 'Atlas' } })

    const { container } = render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    expect(container.querySelector('[data-slot="hb-running-routines-tray"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="winkfold-avatar"]')).not.toBeNull()
    expect(screen.getByText('Daily Digest')).toBeTruthy()
    expect(screen.getByText('Atlas · 0:04')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(2000)
    })

    expect(screen.getByText('Atlas · 0:06')).toBeTruthy()
  })

  it('calls cancelCronJobRun with job id and profile when Stop is clicked', async () => {
    const job = makeRunningJob('job-stop', 'Build Monitor', 'ops', '2026-12-18T12:00:05.000Z')
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop Build Monitor' }))
    })

    expect(cancelCronJobRunMock).toHaveBeenCalledWith('job-stop', { profile: 'ops' })
  })

  it('sets $cronFocusJobId and navigates to /routines when clicking the routine row', async () => {
    const job = makeRunningJob('job-open', 'Inbox Triage', 'default', '2026-12-18T12:00:02.000Z')
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByText('Inbox Triage'))
    })

    expect($cronFocusJobId.get()).toBe('job-open')
    expect(screen.getByTestId('location-path').textContent).toBe('/routines')
  })

  it('opens immediately via live_execution.session_id with non-default profile ownerRoute', async () => {
    const job = {
      ...makeRunningJob('job-live', 'Market Watch', 'scout', '2026-12-18T12:00:02.000Z'),
      live_execution: {
        claimed_at: '2026-12-18T12:00:02.000Z',
        id: 'exec-live-1',
        session_id: 'live-sess-1',
        status: 'running'
      }
    } as unknown as CronJob
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByText('Market Watch'))
    })

    expect(getCronJobRunsMock).not.toHaveBeenCalled()
    expect(openCronRunMock).toHaveBeenCalledTimes(1)
    expect(openSessionMock).toHaveBeenCalledWith('live-sess-1', expect.any(Function), 'in-place', {
      ownerRoute: { connectionId: 'local', profile: 'scout', targetProfile: 'scout' },
      workspaceMode: 'sessions'
    })
  })

  it('opens active session from $cronSessions matching live_execution.id without polling runs', async () => {
    const job = {
      ...makeRunningJob('job-store', 'Log Digest', 'scout', '2026-12-18T12:00:02.000Z'),
      live_execution: {
        claimed_at: '2026-12-18T12:00:02.000Z',
        id: 'exec-store-1',
        status: 'running'
      }
    } as unknown as CronJob
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])
    $cronSessions.set([
      {
        connection_id: 'local',
        cron_execution_id: 'exec-store-1',
        ended_at: null,
        id: 'store-cron-1',
        last_active: Date.now() / 1000,
        profile: 'scout',
        scheduler_owned: true,
        source: 'cron'
      } as unknown as SessionInfo
    ])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByText('Log Digest'))
    })

    expect(getCronJobRunsMock).not.toHaveBeenCalled()
    expect(openSessionMock).toHaveBeenCalledWith('store-cron-1', expect.any(Function), 'in-place', {
      ownerRoute: { connectionId: 'local', profile: 'scout', targetProfile: 'scout' },
      workspaceMode: 'sessions'
    })
  })

  it('skips script output docs and opens active cron run from getCronJobRuns with fallback profile route', async () => {
    const job = {
      ...makeRunningJob('job-runs', 'Nightly Audit', 'scout', '2026-12-18T12:00:02.000Z'),
      live_execution: {
        claimed_at: '2026-12-18T12:00:02.000Z',
        id: 'exec-run-2',
        status: 'running'
      }
    } as unknown as CronJob
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])
    getCronJobRunsMock.mockResolvedValue([
      {
        id: 'output-doc-1',
        source: 'cron_output'
      },
      {
        cron_execution_id: 'exec-run-2',
        ended_at: null,
        id: 'live-run-2',
        is_active: true,
        last_active: Date.now() / 1000,
        scheduler_owned: true,
        source: 'cron'
      }
    ])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByText('Nightly Audit'))
    })

    expect(getCronJobRunsMock).toHaveBeenCalledWith('job-runs', 10, { profile: 'scout' })
    expect(openSessionMock).toHaveBeenCalledWith('live-run-2', expect.any(Function), 'in-place', {
      ownerRoute: { connectionId: 'local', profile: 'scout', targetProfile: 'scout' },
      workspaceMode: 'sessions'
    })
  })

  it('falls back to /routines when only previous finished runs exist', async () => {
    const job = {
      ...makeRunningJob('job-old', 'Weekly Brief', 'scout', '2026-12-18T12:00:09.000Z'),
      live_execution: {
        claimed_at: '2026-12-18T12:00:09.000Z',
        id: 'exec-new',
        status: 'running'
      }
    } as unknown as CronJob
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])
    getCronJobRunsMock.mockResolvedValue([
      {
        cron_execution_id: 'exec-old',
        ended_at: Date.parse('2026-12-17T12:05:00.000Z') / 1000,
        id: 'old-run-1',
        is_active: false,
        last_active: Date.parse('2026-12-17T12:05:00.000Z') / 1000,
        scheduler_owned: false,
        source: 'cron'
      }
    ])

    render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    await act(async () => {
      fireEvent.click(screen.getByText('Weekly Brief'))
    })

    expect(openSessionMock).not.toHaveBeenCalled()
    expect($cronFocusJobId.get()).toBe('job-old')
    expect(screen.getByTestId('location-path').textContent).toBe('/routines')
  })

  it('prevents duplicate lookups on double-click while run lookup is in flight', async () => {
    let resolveRuns!: (rows: unknown[]) => void
    const pendingRuns = new Promise<unknown[]>(resolve => {
      resolveRuns = resolve
    })
    const job = makeRunningJob('job-race', 'Slow Lookup', 'scout', '2026-12-18T12:00:02.000Z')
    getCronJobsMock.mockResolvedValue([job])
    $cronJobs.set([job])
    getCronJobRunsMock.mockReturnValue(pendingRuns)

    const { container } = render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    const rowButton = container.querySelector('.hb-routine-tray-main') as HTMLButtonElement
    act(() => {
      fireEvent.click(rowButton)
      fireEvent.click(rowButton)
    })

    expect(getCronJobRunsMock).toHaveBeenCalledTimes(1)
    expect(rowButton.getAttribute('aria-busy')).toBe('true')

    await act(async () => {
      resolveRuns([])
    })

    expect(screen.getByTestId('location-path').textContent).toBe('/routines')
  })

  it('renders a collapsible header for multiple running routines', () => {
    const jobA = makeRunningJob('job-a', 'Morning Sync', 'default', '2026-12-18T12:00:00.000Z')
    const jobB = makeRunningJob('job-b', 'PR Sweeper', 'atlas', '2026-12-18T12:00:05.000Z')
    getCronJobsMock.mockResolvedValue([jobA, jobB])
    $cronJobs.set([jobA, jobB])

    const { container } = render(
      <Wrapper>
        <HermesBotRunningRoutinesTray />
      </Wrapper>
    )

    const header = screen.getByRole('button', { name: /2 routines running/i })
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelectorAll('[data-slot="hb-running-routine-row"]')).toHaveLength(2)

    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelectorAll('[data-slot="hb-running-routine-row"]')).toHaveLength(0)

    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelectorAll('[data-slot="hb-running-routine-row"]')).toHaveLength(2)
  })
})
