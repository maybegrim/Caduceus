import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  autoDescribeBot,
  openBotTerminal,
  readBotTextFile,
  resolveBotMemoryFilePath,
  runPromptSizeCheck,
  writeBotTextFile
} from './bot-brain-ops'

const hermesApiMock = vi.fn()

vi.mock('./client', () => ({
  capabilityScoped: (scope?: { connectionId?: string | null; profile?: string | null }) => ({
    ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}),
    ...(scope?.profile ? { profile: scope.profile } : {})
  }),
  hermesApi: (...args: unknown[]) => hermesApiMock(...args)
}))

describe('bot-brain-ops', () => {
  beforeEach(() => {
    hermesApiMock.mockReset()
  })

  it('resolves memory paths from profile path or fallback home', () => {
    expect(resolveBotMemoryFilePath('scout', 'MEMORY.md', 'C:\\data\\profiles\\scout\\')).toBe(
      'C:\\data\\profiles\\scout\\memories\\MEMORY.md'
    )
    expect(resolveBotMemoryFilePath('scout', 'USER.md', '/home/user/.hermes/profiles/scout')).toBe(
      '/home/user/.hermes/profiles/scout/memories/USER.md'
    )
    expect(resolveBotMemoryFilePath('default', 'MEMORY.md', null)).toBe('~/.hermes/memories/MEMORY.md')
    expect(resolveBotMemoryFilePath('scout', 'USER.md', null)).toBe('~/.hermes/profiles/scout/memories/USER.md')
  })

  it('reads and writes bot text files with profile scoping', async () => {
    hermesApiMock.mockResolvedValueOnce({ byteSize: 5, path: '/tmp/MEMORY.md', text: 'hello', truncated: false })
    hermesApiMock.mockResolvedValueOnce({ ok: true, path: '/tmp/MEMORY.md' })

    const readRes = await readBotTextFile('/tmp/MEMORY.md', { connectionId: 'local', profile: 'scout' })
    expect(readRes.text).toBe('hello')
    expect(hermesApiMock).toHaveBeenCalledWith({
      connectionId: 'local',
      path: '/api/fs/read-text?path=%2Ftmp%2FMEMORY.md&full=true&profile=scout',
      profile: 'scout'
    })

    await writeBotTextFile('/tmp/MEMORY.md', 'updated', { connectionId: 'local', profile: 'scout' })
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: { content: 'updated', path: '/tmp/MEMORY.md' },
      connectionId: 'local',
      method: 'POST',
      path: '/api/fs/write-text?profile=scout',
      profile: 'scout'
    })
  })

  it('polls prompt-size action status until completion', async () => {
    hermesApiMock
      .mockResolvedValueOnce({ action_id: 'act-1', name: 'prompt-size', started: true })
      .mockResolvedValueOnce({ exit_code: null, lines: ['Calculating...'], name: 'prompt-size', pid: 1, running: true })
      .mockResolvedValueOnce({
        exit_code: 0,
        lines: ['SOUL.md: 420 tokens', 'MEMORY.md: 180 tokens'],
        name: 'prompt-size',
        pid: 1,
        running: false
      })

    const result = await runPromptSizeCheck({ profile: 'scout' }, { pollIntervalMs: 1, timeoutMs: 2000 })

    expect(result).toEqual({
      ok: true,
      output: 'SOUL.md: 420 tokens\nMEMORY.md: 180 tokens',
      running: false
    })
    expect(hermesApiMock).toHaveBeenNthCalledWith(1, {
      method: 'POST',
      path: '/api/ops/prompt-size?profile=scout',
      profile: 'scout'
    })
    expect(hermesApiMock).toHaveBeenNthCalledWith(3, {
      path: '/api/actions/prompt-size/status?lines=200&action_id=act-1&profile=scout',
      profile: 'scout'
    })
  })

  it('calls open-terminal and describe-auto endpoints', async () => {
    hermesApiMock.mockResolvedValueOnce({ ok: true, command: 'hermes --profile scout' })
    hermesApiMock.mockResolvedValueOnce({ description: 'Research helper', description_auto: true, ok: true })

    await openBotTerminal('scout', { connectionId: 'local', profile: 'scout' })
    await autoDescribeBot('scout', { connectionId: 'local', profile: 'scout' }, true)

    expect(hermesApiMock).toHaveBeenNthCalledWith(1, {
      connectionId: 'local',
      method: 'POST',
      path: '/api/profiles/scout/open-terminal',
      profile: 'scout'
    })
    expect(hermesApiMock).toHaveBeenNthCalledWith(2, {
      body: { overwrite: true },
      connectionId: 'local',
      method: 'POST',
      path: '/api/profiles/scout/describe-auto',
      profile: 'scout'
    })
  })
})
