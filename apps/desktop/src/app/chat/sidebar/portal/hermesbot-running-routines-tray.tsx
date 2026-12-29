import { useStore } from '@nanostores/react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { getApiRequestConnection } from '@/api/client'
import { cancelCronJobRun, type CronRunRow, getCronJobRuns, getCronJobs } from '@/api/cron'
import { jobTitle } from '@/app/cron/job-state'
import { isCronRunRow, openCronRun, reconcileCronRunVerdicts } from '@/app/cron/open-cron-run'
import { jobRunInFlight } from '@/app/cron/run-control'
import { openSession } from '@/app/open-session'
import { AgentOrb } from '@/components/ui/agent-orb'
import { Tip } from '@/components/ui/tooltip'
import { ChevronDown, Loader2, Square } from '@/lib/icons'
import { $botMeta, $lastRoster } from '@/plugins/hermes-bots/data'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { $cronJobs, setCronFocusJobId, setCronJobs } from '@/store/cron'
import { notify, notifyError } from '@/store/notifications'
import { $profiles, defaultAgentDisplayName, normalizeProfileKey, profileLabel } from '@/store/profile'
import { $connection, $cronSessions, $sessions } from '@/store/session'
import { type SessionOwnerRoute, sessionOwnerRouteFromRow } from '@/store/session-request-router'
import type { CronJob, CronJobExecution } from '@/types/cron'
import type { SessionInfo } from '@/types/hermes'

const IDLE_POLL_MS = 15_000
const ACTIVE_POLL_MS = 4_000
const TICK_MS = 1_000
const RUNS_LOOKUP_LIMIT = 10
const CLAIM_START_GRACE_MS = 60_000

type CronExecutionWithSession = CronJobExecution & { session_id?: null | string }
type SessionWithCronJob = SessionInfo & { cron_job_id?: null | string }

function activeExecution(job: CronJob): CronExecutionWithSession | null {
  if (job.live_execution) {
    return job.live_execution as CronExecutionWithSession
  }

  const latest = job.latest_execution as CronExecutionWithSession | null | undefined

  if (latest && (latest.status === 'running' || latest.status === 'claimed')) {
    return latest
  }

  return null
}

function readLiveExecutionSessionId(job: CronJob): string | null {
  const raw = activeExecution(job)?.session_id

  if (typeof raw !== 'string') {
    return null
  }

  const trimmed = raw.trim()

  return trimmed || null
}

function resolveRoutineOwnerRoute(
  fallbackProfile: string,
  row?: Partial<SessionInfo> | null
): SessionOwnerRoute {
  const normalizedFallback = normalizeProfileKey(fallbackProfile || 'default')
  const rowProfile = String(row?.profile ?? '').trim()
  const resolvedProfile = rowProfile ? normalizeProfileKey(rowProfile) : normalizedFallback
  const fromRow = sessionOwnerRouteFromRow(row)

  if (fromRow) {
    return {
      ...fromRow,
      profile: resolvedProfile,
      targetProfile: resolvedProfile
    }
  }

  const connection = $connection.get()
  const connectionId =
    String(row?.connection_id ?? '').trim() ||
    String(getApiRequestConnection() ?? '').trim() ||
    String(connection?.connectionId ?? '').trim() ||
    'local'

  return {
    connectionId,
    profile: resolvedProfile,
    targetProfile: resolvedProfile
  }
}

function matchesProfile(row: SessionInfo, profile: string): boolean {
  const raw = String(row.profile ?? '').trim()

  if (!raw) {
    return profile === 'default'
  }

  return normalizeProfileKey(raw) === profile
}

function findActiveSessionInStore(job: CronJob, profile: string): SessionInfo | null {
  const exec = activeExecution(job)
  const liveSessionId = readLiveExecutionSessionId(job)
  const liveExecId = exec?.id?.trim() || ''
  const candidates = [...$cronSessions.get(), ...$sessions.get()]

  if (liveSessionId) {
    const exact = candidates.find(row => row.id === liveSessionId)

    if (exact) {
      return exact
    }
  }

  const scoped = candidates.filter(row => matchesProfile(row, profile))

  if (liveExecId) {
    const byExec = scoped.find(row => row.cron_execution_id === liveExecId)

    if (byExec) {
      return byExec
    }
  }

  return (
    scoped.find(row => {
      if (!isCronRunRow(row)) {
        return false
      }

      const cronJobId = (row as SessionWithCronJob).cron_job_id
      const matchesJob = cronJobId === job.id || row.id.startsWith(`cron_${job.id}_`)

      if (!matchesJob) {
        return false
      }

      return row.scheduler_owned === true || (row.ended_at == null && row.is_active === true)
    }) ?? null
  )
}

function pickActiveRunRow(runs: readonly CronRunRow[], job: CronJob): CronRunRow | null {
  const chatRuns = runs.filter(run => isCronRunRow(run))

  if (chatRuns.length === 0) {
    return null
  }

  const exec = activeExecution(job)
  const liveExecId = exec?.id?.trim() || ''

  if (liveExecId) {
    const byExec = chatRuns.find(run => run.cron_execution_id === liveExecId)

    if (byExec) {
      return byExec
    }
  }

  const owned = chatRuns.find(run => run.scheduler_owned === true)

  if (owned) {
    return owned
  }

  const active = chatRuns.find(run => run.ended_at == null && run.is_active === true)

  if (active) {
    return active
  }

  const claimedAtMs = jobClaimedAtMs(job)

  if (claimedAtMs !== null) {
    const recentOpen = chatRuns.find(run => {
      if (run.ended_at != null || typeof run.started_at !== 'number') {
        return false
      }

      return run.started_at * 1000 >= claimedAtMs - CLAIM_START_GRACE_MS
    })

    if (recentOpen) {
      return recentOpen
    }
  }

  return null
}

function jobClaimedAtMs(job: CronJob): number | null {
  const raw = job.live_execution?.claimed_at ?? job.latest_execution?.claimed_at

  if (!raw) {
    return null
  }

  const parsed = Date.parse(raw)

  return Number.isFinite(parsed) ? parsed : null
}

export function formatRoutineElapsed(claimedAtMs: number | null, nowMs: number): string {
  if (claimedAtMs === null) {
    return '0:00'
  }

  const totalSeconds = Math.max(0, Math.floor((nowMs - claimedAtMs) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }

  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export const HermesBotRunningRoutinesTray = memo(function HermesBotRunningRoutinesTray() {
  const navigate = useNavigate()
  const cronJobs = useStore($cronJobs)
  const profiles = useStore($profiles)
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [expanded, setExpanded] = useState(true)
  const [stoppingIds, setStoppingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [openingIds, setOpeningIds] = useState<ReadonlySet<string>>(() => new Set())
  const openingRef = useRef<Set<string>>(new Set())

  const runningJobs = useMemo(() => {
    const active = cronJobs.filter(job => jobRunInFlight(job))

    return active.sort((a, b) => {
      const aTime = jobClaimedAtMs(a) ?? Number.POSITIVE_INFINITY
      const bTime = jobClaimedAtMs(b) ?? Number.POSITIVE_INFINITY

      if (aTime !== bTime) {
        return aTime - bTime
      }

      return jobTitle(a).localeCompare(jobTitle(b))
    })
  }, [cronJobs])

  const hasRunning = runningJobs.length > 0

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const pollOnce = async () => {
      if (cancelled) {
        return
      }

      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }

      try {
        const jobs = await getCronJobs('all')

        if (!cancelled && Array.isArray(jobs)) {
          setCronJobs(jobs)
        }
      } catch {
      }
    }

    const scheduleNext = () => {
      clearTimer()

      if (cancelled) {
        return
      }

      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }

      timer = setTimeout(() => {
        void pollOnce().finally(scheduleNext)
      }, hasRunning ? ACTIVE_POLL_MS : IDLE_POLL_MS)
    }

    const handleVisibility = () => {
      if (typeof document === 'undefined') {
        return
      }

      if (document.visibilityState === 'visible') {
        clearTimer()
        void pollOnce().finally(scheduleNext)
      } else {
        clearTimer()
      }
    }

    void pollOnce().finally(scheduleNext)

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }

    return () => {
      cancelled = true
      clearTimer()

      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
    }
  }, [hasRunning])

  useEffect(() => {
    if (!hasRunning) {
      return
    }

    setNowMs(Date.now())
    const interval = setInterval(() => {
      setNowMs(Date.now())
    }, TICK_MS)

    return () => {
      clearInterval(interval)
    }
  }, [hasRunning])

  const resolveBotName = useCallback(
    (profileRaw: string | null | undefined): { displayName: string; profile: string } => {
      const profile = normalizeProfileKey(profileRaw || 'default')
      const bot = hydrateRosterBot({ name: profile, targetProfile: profile }, roster)
      const meta = botRosterMeta(bot, botMetaMap)
      const profileRow = profiles.find(p => normalizeProfileKey(p.name) === profile)
      const displayName =
        meta?.title?.trim() ||
        (profileRow?.bot_title ?? '').trim() ||
        (profileRow ? profileLabel(profileRow) : defaultAgentDisplayName(profile))

      return { displayName, profile }
    },
    [botMetaMap, profiles, roster]
  )

  const handleOpenRoutine = useCallback(
    async (job: CronJob) => {
      if (openingRef.current.has(job.id)) {
        return
      }

      const profile = normalizeProfileKey(job.profile || 'default')
      setCronFocusJobId(job.id)

      const openResolvedRun = (run: Parameters<typeof openCronRun>[0] & Partial<SessionInfo>) => {
        openCronRun(run, sessionId => {
          openSession(sessionId, navigate, 'in-place', {
            ownerRoute: resolveRoutineOwnerRoute(profile, run),
            workspaceMode: 'sessions'
          })
        })
      }

      const liveSessionId = readLiveExecutionSessionId(job)

      if (liveSessionId) {
        const matched = [...$cronSessions.get(), ...$sessions.get()].find(row => row.id === liveSessionId)
        openResolvedRun(
          matched ?? {
            ended_at: null,
            id: liveSessionId,
            last_active: Date.now() / 1000,
            profile,
            scheduler_owned: true,
            source: 'cron'
          }
        )

        return
      }

      const storeMatch = findActiveSessionInStore(job, profile)

      if (storeMatch) {
        openResolvedRun(storeMatch)

        return
      }

      openingRef.current.add(job.id)
      setOpeningIds(prev => {
        const next = new Set(prev)
        next.add(job.id)

        return next
      })

      try {
        const runs = await getCronJobRuns(job.id, RUNS_LOOKUP_LIMIT, { profile })
        reconcileCronRunVerdicts(runs)
        const activeRun = pickActiveRunRow(runs, job)

        if (activeRun?.id) {
          openResolvedRun(activeRun)

          return
        }
      } catch {
      } finally {
        openingRef.current.delete(job.id)
        setOpeningIds(prev => {
          if (!prev.has(job.id)) {
            return prev
          }

          const next = new Set(prev)
          next.delete(job.id)

          return next
        })
      }

      navigate('/routines')
    },
    [navigate]
  )

  const handleStopRoutine = useCallback(async (job: CronJob) => {
    const title = jobTitle(job)
    const profile = normalizeProfileKey(job.profile || 'default')

    setStoppingIds(prev => {
      const next = new Set(prev)
      next.add(job.id)

      return next
    })

    try {
      await cancelCronJobRun(job.id, { profile })
      notify({ kind: 'info', message: `Stopping ${title}`, title: 'Routine stop requested' })

      try {
        const refreshed = await getCronJobs('all')

        if (Array.isArray(refreshed)) {
          setCronJobs(refreshed)
        }
      } catch {
      }
    } catch (error) {
      notifyError(error, `Failed to stop ${title}`)
    } finally {
      setStoppingIds(prev => {
        if (!prev.has(job.id)) {
          return prev
        }

        const next = new Set(prev)
        next.delete(job.id)

        return next
      })
    }
  }, [])

  if (!hasRunning) {
    return null
  }

  const renderRow = (job: CronJob, compact: boolean) => {
    const title = jobTitle(job)
    const { displayName, profile } = resolveBotName(job.profile)
    const elapsed = formatRoutineElapsed(jobClaimedAtMs(job), nowMs)
    const stopping = stoppingIds.has(job.id)
    const opening = openingIds.has(job.id)

    return (
      <div className="hb-routine-tray-row" data-slot="hb-running-routine-row" key={job.id}>
        <button
          aria-busy={opening || undefined}
          className="hb-routine-tray-main"
          disabled={opening}
          onClick={() => void handleOpenRoutine(job)}
          type="button"
        >
          <span className="hb-routine-avatar-wrap">
            <AgentOrb motion="always" profile={profile} size={compact ? 22 : 24} />
            {!compact && <span aria-hidden className="hb-routine-live-dot" data-slot="hb-routine-live-dot" />}
          </span>
          <span className="hb-routine-tray-copy">
            <span className="hb-routine-tray-title">{title}</span>
            <span className="hb-routine-tray-meta tabular-nums">
              {opening ? 'Opening live chat…' : `${displayName} · ${elapsed}`}
            </span>
          </span>
        </button>
        <Tip label={stopping ? `Stopping ${title}` : `Stop ${title}`}>
          <button
            aria-label={`Stop ${title}`}
            className="hb-routine-stop-btn"
            data-slot="hb-routine-stop-btn"
            disabled={stopping}
            onClick={event => {
              event.stopPropagation()
              void handleStopRoutine(job)
            }}
            type="button"
          >
            {stopping ? <Loader2 aria-hidden className="size-3 animate-spin" /> : <Square aria-hidden className="size-2.5 fill-current" />}
          </button>
        </Tip>
      </div>
    )
  }

  return (
    <section
      aria-label="Running routines"
      className="hb-running-routines-tray"
      data-slot="hb-running-routines-tray"
    >
      {runningJobs.length === 1 ? (
        renderRow(runningJobs[0], false)
      ) : (
        <>
          <button
            aria-expanded={expanded}
            className="hb-routine-tray-header"
            data-open={expanded ? 'true' : 'false'}
            data-slot="hb-running-routines-header"
            onClick={() => setExpanded(prev => !prev)}
            type="button"
          >
            <span aria-hidden className="hb-routine-live-dot" data-slot="hb-routine-live-dot" />
            <span className="hb-routine-tray-count">{`${runningJobs.length} routines running`}</span>
            <ChevronDown aria-hidden className="hb-routine-tray-chevron" />
          </button>
          {expanded && (
            <div className="hb-routine-tray-list max-h-44 overflow-y-auto" data-slot="hb-running-routines-list">
              {runningJobs.map(job => renderRow(job, true))}
            </div>
          )}
        </>
      )}
    </section>
  )
})
