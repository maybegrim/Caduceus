import { capabilityScoped, hermesApi, type ProfileScope } from './client'

export interface ModelAnalyticsRow {
  model: string
  provider: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens?: number
  reasoning_tokens?: number
  estimated_cost?: number | null
  actual_cost?: number | null
  sessions: number
  api_calls?: number
  tool_calls?: number
  last_used_at?: number | null
  avg_tokens_per_session?: number
}

export interface ModelsAnalyticsResponse {
  models: ModelAnalyticsRow[]
  totals: Record<string, unknown>
  period_days: number
}

export interface SystemStatsMemory {
  total: number
  available: number
  used: number
  percent: number
}

export interface SystemStatsDisk {
  total: number
  used: number
  free: number
  percent: number
}

export interface SystemStatsProcess {
  pid: number
  rss: number
  num_threads: number
  create_time?: number
}

export interface SystemStatsResponse {
  system?: string
  platform?: string
  arch?: string
  hostname?: string
  python_version?: string
  python_impl?: string
  hermes_version?: string
  cpu_count?: number
  cpu_percent?: number
  uptime_seconds?: number
  psutil?: boolean
  memory?: SystemStatsMemory
  disk?: SystemStatsDisk
  process?: SystemStatsProcess
}

export interface ShellHookRow {
  event: string
  command: string
  matcher?: string | null
  timeout?: number | null
  allowed: boolean
  approved_at?: string | null
  executable: boolean
}

export interface ShellHooksResponse {
  hooks: ShellHookRow[]
  valid_events: string[]
}

export interface ShellHookCreateBody {
  event: string
  command: string
  matcher?: string
  timeout?: number
  approve?: boolean
}

export interface ShellHookDeleteBody {
  event: string
  command: string
}

export interface CheckpointSessionSummary {
  session: string
  files: number
  bytes: number
}

export interface CheckpointsResponse {
  sessions: CheckpointSessionSummary[]
  total_bytes: number
}

export interface CredentialPoolEntry {
  index: number
  id?: string
  label: string
  auth_type?: string
  source?: string
  priority?: number
  last_status?: string | null
  request_count?: number
  token_preview: string
  has_refresh?: boolean
}

export interface CredentialPoolProviderGroup {
  provider: string
  entries: CredentialPoolEntry[]
}

export interface CredentialPoolResponse {
  providers: CredentialPoolProviderGroup[]
}

export interface CredentialPoolAddBody {
  provider: string
  api_key: string
  label?: string
}

export interface RawConfigResponse {
  yaml: string
  path: string
}

export function getModelsAnalytics(days: number, scope?: ProfileScope): Promise<ModelsAnalyticsResponse> {
  return hermesApi<ModelsAnalyticsResponse>({
    ...capabilityScoped(scope),
    path: `/api/analytics/models?days=${encodeURIComponent(String(days))}`
  })
}

export function getSystemStats(scope?: ProfileScope): Promise<SystemStatsResponse> {
  return hermesApi<SystemStatsResponse>({
    ...capabilityScoped(scope),
    path: '/api/system/stats'
  })
}

export function listShellHooks(scope?: ProfileScope): Promise<ShellHooksResponse> {
  return hermesApi<ShellHooksResponse>({
    ...capabilityScoped(scope),
    path: '/api/ops/hooks'
  })
}

export function createShellHook(
  body: ShellHookCreateBody,
  scope?: ProfileScope
): Promise<{ ok: boolean; event: string; command: string; approved: boolean }> {
  return hermesApi<{ ok: boolean; event: string; command: string; approved: boolean }>({
    ...capabilityScoped(scope),
    path: '/api/ops/hooks',
    method: 'POST',
    body
  })
}

export function deleteShellHook(body: ShellHookDeleteBody, scope?: ProfileScope): Promise<{ ok: boolean }> {
  return hermesApi<{ ok: boolean }>({
    ...capabilityScoped(scope),
    path: '/api/ops/hooks',
    method: 'DELETE',
    body
  })
}

export function listCheckpoints(scope?: ProfileScope): Promise<CheckpointsResponse> {
  return hermesApi<CheckpointsResponse>({
    ...capabilityScoped(scope),
    path: '/api/ops/checkpoints'
  })
}

export function pruneCheckpoints(scope?: ProfileScope): Promise<{ ok?: boolean; pid?: number; name?: string }> {
  return hermesApi<{ ok?: boolean; pid?: number; name?: string }>({
    ...capabilityScoped(scope),
    path: '/api/ops/checkpoints/prune',
    method: 'POST',
    body: {}
  })
}

export function listCredentialPool(scope?: ProfileScope): Promise<CredentialPoolResponse> {
  return hermesApi<CredentialPoolResponse>({
    ...capabilityScoped(scope),
    path: '/api/credentials/pool'
  })
}

export function addCredentialPoolEntry(
  body: CredentialPoolAddBody,
  scope?: ProfileScope
): Promise<{ ok: boolean; provider: string; count: number }> {
  return hermesApi<{ ok: boolean; provider: string; count: number }>({
    ...capabilityScoped(scope),
    path: '/api/credentials/pool',
    method: 'POST',
    body
  })
}

export function removeCredentialPoolEntry(
  provider: string,
  index: number,
  scope?: ProfileScope
): Promise<{ ok?: boolean; removed?: string }> {
  return hermesApi<{ ok?: boolean; removed?: string }>({
    ...capabilityScoped(scope),
    path: `/api/credentials/pool/${encodeURIComponent(provider)}/${encodeURIComponent(String(index))}`,
    method: 'DELETE'
  })
}

export function getRawConfig(scope?: ProfileScope): Promise<RawConfigResponse> {
  return hermesApi<RawConfigResponse>({
    ...capabilityScoped(scope),
    path: '/api/config/raw'
  })
}

export function updateRawConfig(yamlText: string, scope?: ProfileScope): Promise<{ ok: boolean }> {
  const scoped = capabilityScoped(scope)

  return hermesApi<{ ok: boolean }>({
    ...scoped,
    path: '/api/config/raw',
    method: 'PUT',
    body: {
      yaml_text: yamlText,
      ...(scoped.profile ? { profile: scoped.profile } : {})
    }
  })
}
