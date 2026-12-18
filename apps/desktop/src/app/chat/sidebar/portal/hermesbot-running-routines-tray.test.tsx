// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { $cronFocusJobId, $cronJobs } from '@/store/cron'
import { $profiles } from '@/store/profile'
import type { CronJob } from '@/types/cron'

import { HermesBotRunningRoutinesTray } from './hermesbot-running-routines-tray'

const getCronJobsMock = vi.fn<() => Promise<CronJob[]>>()
const cancelCronJobRunMock = vi.fn()
const getCronJobRunsMock = vi.fn()

vi.mock('@/api/cron', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/cron')>()

  return {
    ...actual,
    cancelCronJobRun: (...args: unknown[]) => cancelCronJobRunMock(...args),
    getCronJobRuns: (...args: unknown[]) => getCronJobRunsMock(...args),
    getCronJobs: (...args: unknown[]) => getCronJobsMock(...(args as []))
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
  $cronJobs.set([])
  $cronFocusJobId.set(null)
  $profiles.set([])
  $lastRoster.set([])
  $botMeta.set({})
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
