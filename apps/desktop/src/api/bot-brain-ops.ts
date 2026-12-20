import type { ActionResponse, ActionStatusResponse } from '@/types/hermes'

import { capabilityScoped, hermesApi, type ProfileScope } from './client'

export interface BotTextFileResult {
  binary?: boolean
  byteSize: number
  language?: string
  mimeType?: string
  path: string
  text: string
  truncated: boolean
}

export interface BotTextFileWriteResult {
  ok: boolean
  path?: string
}

export interface PromptSizeCheckResult {
  error?: string
  ok: boolean
  output: string
  running: boolean
}

export interface OpenBotTerminalResult {
  command?: string
  ok: boolean
}

export interface AutoDescribeBotResult {
  description?: string
  description_auto?: boolean
  ok: boolean
  reason?: string
}

function profileQuerySuffix(scope: ProfileScope | undefined, joiner: '?' | '&'): string {
  const profile = (typeof scope === 'string' ? scope : scope?.profile)?.trim()

  return profile ? `${joiner}profile=${encodeURIComponent(profile)}` : ''
}

export function resolveBotMemoryFilePath(
  profile: string,
  filename: 'MEMORY.md' | 'USER.md',
  profilePath?: string | null
): string {
  const trimmed = profilePath?.trim()

  if (trimmed) {
    const sep = trimmed.includes('\\') ? '\\' : '/'
    const cleanBase = trimmed.replace(/[\\/]+$/, '')

    return `${cleanBase}${sep}memories${sep}${filename}`
  }

  const normalized = profile.trim() || 'default'

  return normalized === 'default'
    ? `~/.hermes/memories/${filename}`
    : `~/.hermes/profiles/${normalized}/memories/${filename}`
}

export function readBotTextFile(path: string, scope?: ProfileScope): Promise<BotTextFileResult> {
  return hermesApi<BotTextFileResult>({
    ...capabilityScoped(scope),
    path: `/api/fs/read-text?path=${encodeURIComponent(path)}&full=true${profileQuerySuffix(scope, '&')}`
  })
}

export function writeBotTextFile(
  path: string,
  content: string,
  scope?: ProfileScope
): Promise<BotTextFileWriteResult> {
  return hermesApi<BotTextFileWriteResult>({
    ...capabilityScoped(scope),
    body: { content, path },
    method: 'POST',
    path: `/api/fs/write-text${profileQuerySuffix(scope, '?')}`
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    globalThis.setTimeout(resolve, ms)
  })
}

export async function runPromptSizeCheck(
  scope?: ProfileScope,
  options?: { pollIntervalMs?: number; timeoutMs?: number }
): Promise<PromptSizeCheckResult> {
  const pollIntervalMs = options?.pollIntervalMs ?? 400
  const timeoutMs = options?.timeoutMs ?? 15_000
  const deadline = Date.now() + timeoutMs

  let actionId: string | undefined

  try {
    const started = await hermesApi<ActionResponse & { action_id?: string }>({
      ...capabilityScoped(scope),
      method: 'POST',
      path: `/api/ops/prompt-size${profileQuerySuffix(scope, '?')}`
    })

    if (typeof started?.action_id === 'string' && started.action_id.trim()) {
      actionId = started.action_id.trim()
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'Failed to start prompt size check',
      ok: false,
      output: '',
      running: false
    }
  }

  let lastOutput = ''

  while (Date.now() <= deadline) {
    try {
      const actionParam = actionId ? `&action_id=${encodeURIComponent(actionId)}` : ''
      const status = await hermesApi<ActionStatusResponse>({
        ...capabilityScoped(scope),
        path: `/api/actions/prompt-size/status?lines=200${actionParam}${profileQuerySuffix(scope, '&')}`
      })
      const lines = Array.isArray(status?.lines) ? status.lines : []
      lastOutput = lines.join('\n').trim()

      if (!status?.running) {
        const exitCode = status?.exit_code
        const ok = exitCode === null || exitCode === undefined || exitCode === 0

        return {
          ...(ok ? {} : { error: `Exited with code ${exitCode}` }),
          ok,
          output: lastOutput,
          running: false
        }
      }
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Failed to poll prompt size check',
        ok: false,
        output: lastOutput,
        running: false
      }
    }

    if (Date.now() + pollIntervalMs > deadline) {
      break
    }

    await sleep(pollIntervalMs)
  }

  return {
    error: 'Timed out waiting for prompt size check',
    ok: false,
    output: lastOutput,
    running: true
  }
}

export function openBotTerminal(profile: string, scope?: ProfileScope): Promise<OpenBotTerminalResult> {
  return hermesApi<OpenBotTerminalResult>({
    ...capabilityScoped(scope),
    method: 'POST',
    path: `/api/profiles/${encodeURIComponent(profile)}/open-terminal`
  })
}

export function autoDescribeBot(
  profile: string,
  scope?: ProfileScope,
  overwrite = true
): Promise<AutoDescribeBotResult> {
  return hermesApi<AutoDescribeBotResult>({
    ...capabilityScoped(scope),
    body: { overwrite },
    method: 'POST',
    path: `/api/profiles/${encodeURIComponent(profile)}/describe-auto`
  })
}
