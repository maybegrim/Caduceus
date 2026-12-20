import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  addCredentialPoolEntry,
  type CheckpointsResponse,
  createShellHook,
  type CredentialPoolProviderGroup,
  deleteShellHook,
  getRawConfig,
  getSystemStats,
  listCheckpoints,
  listCredentialPool,
  listShellHooks,
  pruneCheckpoints,
  removeCredentialPoolEntry,
  type ShellHookRow,
  type SystemStatsResponse,
  updateRawConfig
} from '@/api/caduceus-backend-ops'
import type { ProfileScope } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { RefreshCw, Save, Trash2 } from '@/lib/icons'
import { $activeConnectionId } from '@/store/connections'
import { notify, notifyError } from '@/store/notifications'
import { $activeGatewayProfile } from '@/store/profile'

import { SettingsCard, SettingsDisclosure, SettingsGroup } from './settings-card'

function formatBytes(bytes: number | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—'
  }

  if (bytes < 1024) {
    return `${Math.round(bytes)} B`
  }

  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let idx = 0

  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }

  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[idx]}`
}

function formatUptime(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '—'
  }

  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const mins = Math.floor((seconds % 3600) / 60)

  if (days > 0) {
    return `${days}d ${hours}h`
  }

  if (hours > 0) {
    return `${hours}h ${mins}m`
  }

  return `${mins}m`
}

function useActiveBackendScope(): ProfileScope {
  const connectionId = useStore($activeConnectionId)
  const profile = useStore($activeGatewayProfile)

  return useMemo(
    () => ({
      ...(connectionId ? { connectionId } : {}),
      profile: profile || 'default'
    }),
    [connectionId, profile]
  )
}

function HostStatsSection({ scope }: { scope: ProfileScope }) {
  const [stats, setStats] = useState<SystemStatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      setStats(await getSystemStats(scope))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const tiles = stats
    ? [
        { label: 'Hermes', value: stats.hermes_version ? `v${stats.hermes_version}` : '—' },
        { label: 'Platform', value: [stats.system, stats.arch].filter(Boolean).join(' ') || '—' },
        { label: 'Python', value: stats.python_version || '—' },
        {
          label: 'CPU',
          value:
            typeof stats.cpu_percent === 'number'
              ? `${stats.cpu_percent.toFixed(1)}%${stats.cpu_count ? ` (${stats.cpu_count}c)` : ''}`
              : stats.cpu_count
                ? `${stats.cpu_count} cores`
                : '—'
        },
        {
          label: 'Memory',
          value: stats.memory
            ? `${formatBytes(stats.memory.used)} / ${formatBytes(stats.memory.total)} (${Math.round(stats.memory.percent)}%)`
            : '—'
        },
        {
          label: 'Disk',
          value: stats.disk
            ? `${formatBytes(stats.disk.used)} / ${formatBytes(stats.disk.total)} (${Math.round(stats.disk.percent)}%)`
            : '—'
        },
        { label: 'Uptime', value: formatUptime(stats.uptime_seconds) },
        {
          label: 'Process RSS',
          value: stats.process ? `${formatBytes(stats.process.rss)} · PID ${stats.process.pid}` : '—'
        }
      ]
    : []

  return (
    <SettingsGroup
      action={
        <Button disabled={loading} onClick={() => void refresh()} size="xs" type="button" variant="ghost">
          <RefreshCw className={loading ? 'size-3 animate-spin' : 'size-3'} />
          Refresh
        </Button>
      }
      title="Host System Stats"
    >
      <SettingsCard>
        <div className="global-settings-card-body py-3" data-slot="caduceus-host-stats">
          {error ? (
            <p className="text-xs text-destructive">{error}</p>
          ) : loading && !stats ? (
            <p className="text-xs text-(--ui-text-tertiary)">Loading host metrics…</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
              {tiles.map(tile => (
                <div className="min-w-0" key={tile.label}>
                  <dt className="text-[0.6875rem] uppercase tracking-wider text-(--ui-text-tertiary)">
                    {tile.label}
                  </dt>
                  <dd className="truncate text-xs font-medium tabular-nums text-(--ui-text-primary)">
                    {tile.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </SettingsCard>
    </SettingsGroup>
  )
}

function HooksSection({ scope }: { scope: ProfileScope }) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hooks, setHooks] = useState<ShellHookRow[]>([])
  const [validEvents, setValidEvents] = useState<string[]>([])
  const [eventName, setEventName] = useState('')
  const [command, setCommand] = useState('')
  const [matcher, setMatcher] = useState('')
  const [approve, setApprove] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await listShellHooks(scope)
      setHooks(Array.isArray(res.hooks) ? res.hooks : [])
      const events = Array.isArray(res.valid_events) ? res.valid_events : []
      setValidEvents(events)
      setEventName(prev => prev || events[0] || '')
      setLoaded(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setLoaded(false)
  }, [scope])

  useEffect(() => {
    if (open && !loaded && !loading) {
      void load()
    }
  }, [load, loaded, loading, open])

  const handleAdd = async (evt: React.FormEvent) => {
    evt.preventDefault()

    if (!eventName.trim() || !command.trim() || submitting) {
      return
    }

    setSubmitting(true)

    try {
      await createShellHook(
        {
          event: eventName.trim(),
          command: command.trim(),
          ...(matcher.trim() ? { matcher: matcher.trim() } : {}),
          approve
        },
        scope
      )
      setCommand('')
      setMatcher('')
      notify({ kind: 'success', message: `Added hook for ${eventName.trim()}` })
      await load()
    } catch (cause) {
      notifyError(cause, 'Failed to add hook')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (hook: ShellHookRow) => {
    try {
      await deleteShellHook({ event: hook.event, command: hook.command }, scope)
      notify({ kind: 'success', message: `Removed hook for ${hook.event}` })
      await load()
    } catch (cause) {
      notifyError(cause, 'Failed to remove hook')
    }
  }

  return (
    <SettingsDisclosure onOpenChange={setOpen} open={open} title="Lifecycle Hooks">
      <div className="flex flex-col gap-3 py-2" data-slot="caduceus-hooks-section">
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {loading && !loaded ? (
          <p className="text-xs text-(--ui-text-tertiary)">Loading hooks…</p>
        ) : hooks.length === 0 ? (
          <p className="text-xs text-(--ui-text-tertiary)">No shell hooks configured.</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {hooks.map((hook, idx) => (
              <div
                className="flex items-center justify-between gap-3 rounded-md border border-(--portal-stroke-hairline) px-3 py-2 text-xs"
                key={`${hook.event}:${hook.command}:${idx}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium text-(--ui-text-primary)">{hook.event}</span>
                    {hook.matcher ? (
                      <span className="text-[0.6875rem] text-(--ui-text-tertiary)">matcher: {hook.matcher}</span>
                    ) : null}
                    <span className="text-[0.6875rem] text-(--ui-text-tertiary)">
                      {hook.allowed ? 'Approved' : 'Needs approval'}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[0.6875rem] text-(--ui-text-secondary)">
                    {hook.command}
                  </div>
                </div>
                <Button
                  aria-label={`Delete ${hook.event} hook`}
                  onClick={() => void handleDelete(hook)}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <form className="flex flex-col gap-2 rounded-md border border-(--portal-stroke-hairline) p-3" onSubmit={evt => void handleAdd(evt)}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {validEvents.length > 0 ? (
              <Select onValueChange={setEventName} value={eventName}>
                <SelectTrigger aria-label="Hook event" className="h-8 text-xs" size="sm">
                  <SelectValue placeholder="Event" />
                </SelectTrigger>
                <SelectContent>
                  {validEvents.map(ev => (
                    <SelectItem key={ev} value={ev}>
                      {ev}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                aria-label="Hook event"
                className="h-8 text-xs"
                onChange={evt => setEventName(evt.target.value)}
                placeholder="Event name"
                value={eventName}
              />
            )}
            <Input
              aria-label="Hook matcher"
              className="h-8 text-xs"
              onChange={evt => setMatcher(evt.target.value)}
              placeholder="Optional matcher"
              value={matcher}
            />
          </div>
          <Input
            aria-label="Hook command"
            className="h-8 font-mono text-xs"
            onChange={evt => setCommand(evt.target.value)}
            placeholder="Command to run"
            value={command}
          />
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-(--ui-text-secondary)">
              <Switch checked={approve} onCheckedChange={setApprove} size="xs" />
              Approve immediately
            </label>
            <Button disabled={!eventName.trim() || !command.trim() || submitting} size="xs" type="submit">
              {submitting ? 'Adding…' : 'Add Hook'}
            </Button>
          </div>
        </form>
      </div>
    </SettingsDisclosure>
  )
}

function CheckpointsSection({ scope }: { scope: ProfileScope }) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pruning, setPruning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<CheckpointsResponse | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      setData(await listCheckpoints(scope))
      setLoaded(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setLoaded(false)
  }, [scope])

  useEffect(() => {
    if (open && !loaded && !loading) {
      void load()
    }
  }, [load, loaded, loading, open])

  const handlePrune = async () => {
    setPruning(true)

    try {
      await pruneCheckpoints(scope)
      notify({ kind: 'success', message: 'Checkpoint prune started' })
      await load()
    } catch (cause) {
      notifyError(cause, 'Failed to prune checkpoints')
    } finally {
      setPruning(false)
    }
  }

  return (
    <SettingsDisclosure onOpenChange={setOpen} open={open} title="Checkpoints">
      <div className="flex flex-col gap-3 py-2" data-slot="caduceus-checkpoints-section">
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {loading && !data ? (
          <p className="text-xs text-(--ui-text-tertiary)">Loading checkpoints…</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-(--ui-text-secondary)">
              <span className="font-semibold tabular-nums text-(--ui-text-primary)">
                {data?.sessions.length ?? 0}
              </span>{' '}
              session checkpoint store(s) ·{' '}
              <span className="font-semibold tabular-nums text-(--ui-text-primary)">
                {formatBytes(data?.total_bytes ?? 0)}
              </span>{' '}
              total
            </div>
            <div className="flex items-center gap-2">
              <Button disabled={loading} onClick={() => void load()} size="xs" type="button" variant="ghost">
                <RefreshCw className={loading ? 'size-3 animate-spin' : 'size-3'} />
                Refresh
              </Button>
              <Button
                disabled={pruning || (data?.sessions.length ?? 0) === 0}
                onClick={() => void handlePrune()}
                size="xs"
                type="button"
                variant="outline"
              >
                {pruning ? 'Pruning…' : 'Prune Checkpoints'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </SettingsDisclosure>
  )
}

function CredentialPoolSection({ scope }: { scope: ProfileScope }) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [groups, setGroups] = useState<CredentialPoolProviderGroup[]>([])
  const [provider, setProvider] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await listCredentialPool(scope)
      setGroups(Array.isArray(res.providers) ? res.providers : [])
      setLoaded(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setLoaded(false)
  }, [scope])

  useEffect(() => {
    if (open && !loaded && !loading) {
      void load()
    }
  }, [load, loaded, loading, open])

  const handleAdd = async (evt: React.FormEvent) => {
    evt.preventDefault()

    if (!provider.trim() || !apiKey.trim() || saving) {
      return
    }

    setSaving(true)

    try {
      await addCredentialPoolEntry(
        {
          provider: provider.trim(),
          api_key: apiKey.trim(),
          ...(label.trim() ? { label: label.trim() } : {})
        },
        scope
      )
      setApiKey('')
      setLabel('')
      notify({ kind: 'success', message: `Added key to ${provider.trim()} pool` })
      await load()
    } catch (cause) {
      notifyError(cause, 'Failed to add pooled key')
    } finally {
      setSaving(false)
    }
  }

  const handleRemove = async (providerId: string, index: number) => {
    try {
      await removeCredentialPoolEntry(providerId, index, scope)
      notify({ kind: 'success', message: `Removed key #${index} from ${providerId}` })
      await load()
    } catch (cause) {
      notifyError(cause, 'Failed to remove pooled key')
    }
  }

  return (
    <SettingsDisclosure onOpenChange={setOpen} open={open} title="API Credential Pool">
      <div className="flex flex-col gap-3 py-2" data-slot="caduceus-credential-pool">
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {loading && !loaded ? (
          <p className="text-xs text-(--ui-text-tertiary)">Loading credential pool…</p>
        ) : groups.length === 0 ? (
          <p className="text-xs text-(--ui-text-tertiary)">No pooled API keys configured.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {groups.map(group => (
              <div className="rounded-md border border-(--portal-stroke-hairline) p-2.5" key={group.provider}>
                <div className="mb-1.5 text-xs font-semibold text-(--ui-text-primary)">{group.provider}</div>
                <div className="flex flex-col gap-1">
                  {group.entries.map(entry => (
                    <div
                      className="flex items-center justify-between gap-2 text-xs"
                      key={`${group.provider}:${entry.id ?? entry.index}`}
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-(--ui-text-primary)">{entry.label}</span>
                        <span className="ml-2 font-mono text-[0.6875rem] text-(--ui-text-tertiary)">
                          {entry.token_preview}
                        </span>
                        <span className="ml-2 text-[0.6875rem] text-(--ui-text-tertiary)">
                          {entry.request_count ?? 0} req · {entry.last_status || 'ready'}
                        </span>
                      </div>
                      <Button
                        aria-label={`Remove ${entry.label} from ${group.provider}`}
                        onClick={() => void handleRemove(group.provider, entry.index)}
                        size="icon-xs"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <form className="grid grid-cols-1 gap-2 rounded-md border border-(--portal-stroke-hairline) p-3 sm:grid-cols-4" onSubmit={evt => void handleAdd(evt)}>
          <Input
            aria-label="Pool provider"
            className="h-8 text-xs"
            onChange={evt => setProvider(evt.target.value)}
            placeholder="Provider (e.g. openai)"
            value={provider}
          />
          <Input
            aria-label="Pool key label"
            className="h-8 text-xs"
            onChange={evt => setLabel(evt.target.value)}
            placeholder="Label (optional)"
            value={label}
          />
          <Input
            aria-label="Pool API key"
            className="h-8 font-mono text-xs"
            onChange={evt => setApiKey(evt.target.value)}
            placeholder="API key"
            type="password"
            value={apiKey}
          />
          <Button disabled={!provider.trim() || !apiKey.trim() || saving} size="xs" type="submit">
            {saving ? 'Adding…' : 'Add Key'}
          </Button>
        </form>
      </div>
    </SettingsDisclosure>
  )
}

function RawConfigSection({ scope }: { scope: ProfileScope }) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [path, setPath] = useState('')
  const [savedYaml, setSavedYaml] = useState('')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await getRawConfig(scope)
      setPath(res.path || '')
      setSavedYaml(res.yaml || '')
      setDraft(res.yaml || '')
      setLoaded(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setLoaded(false)
  }, [scope])

  useEffect(() => {
    if (open && !loaded && !loading) {
      void load()
    }
  }, [load, loaded, loading, open])

  const dirty = draft !== savedYaml

  const handleSave = async () => {
    if (!dirty || saving) {
      return
    }

    setSaving(true)
    setError(null)

    try {
      await updateRawConfig(draft, scope)
      setSavedYaml(draft)
      notify({ kind: 'success', message: 'Saved config.yaml' })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsDisclosure onOpenChange={setOpen} open={open} title="Raw config.yaml">
      <div className="flex flex-col gap-2.5 py-2" data-slot="caduceus-raw-config">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="truncate font-mono text-[0.6875rem] text-(--ui-text-tertiary)">
            {path || 'config.yaml'}
          </span>
          {dirty ? <span className="font-medium text-(--ui-accent)">Unsaved changes</span> : null}
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {loading && !loaded ? (
          <p className="text-xs text-(--ui-text-tertiary)">Loading config.yaml…</p>
        ) : (
          <Textarea
            aria-label="Raw config.yaml editor"
            className="min-h-[220px] font-mono text-xs leading-relaxed"
            onChange={evt => setDraft(evt.target.value)}
            value={draft}
          />
        )}
        <div className="flex items-center justify-end gap-2">
          <Button disabled={loading} onClick={() => void load()} size="xs" type="button" variant="ghost">
            Reload
          </Button>
          <Button disabled={!dirty || saving || !loaded} onClick={() => void handleSave()} size="xs" type="button">
            <Save className="size-3" />
            {saving ? 'Saving…' : 'Save config.yaml'}
          </Button>
        </div>
      </div>
    </SettingsDisclosure>
  )
}

export function CaduceusBackendControls() {
  const scope = useActiveBackendScope()

  return (
    <>
      <HostStatsSection scope={scope} />
      <HooksSection scope={scope} />
      <CheckpointsSection scope={scope} />
      <CredentialPoolSection scope={scope} />
      <RawConfigSection scope={scope} />
    </>
  )
}
