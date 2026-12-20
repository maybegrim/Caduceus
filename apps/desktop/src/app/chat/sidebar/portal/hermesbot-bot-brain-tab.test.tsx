import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $profiles } from '@/store/profile'

import { HermesBotBrainTab } from './hermesbot-bot-brain-tab'

const readBotTextFileMock = vi.fn()
const writeBotTextFileMock = vi.fn()
const runPromptSizeCheckMock = vi.fn()
const getProfileSoulMock = vi.fn()
const updateProfileSoulMock = vi.fn()
const getMemoryStatusMock = vi.fn()

vi.mock('@/api/bot-brain-ops', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/bot-brain-ops')>()

  return {
    ...actual,
    readBotTextFile: (...args: unknown[]) => readBotTextFileMock(...args),
    runPromptSizeCheck: (...args: unknown[]) => runPromptSizeCheckMock(...args),
    writeBotTextFile: (...args: unknown[]) => writeBotTextFileMock(...args)
  }
})

vi.mock('@/api/profiles', () => ({
  getProfileSoul: (...args: unknown[]) => getProfileSoulMock(...args),
  updateProfileSoul: (...args: unknown[]) => updateProfileSoulMock(...args)
}))

vi.mock('@/api/skills', () => ({
  getSkills: vi.fn().mockResolvedValue([]),
  setSkillEnabled: vi.fn().mockResolvedValue({ ok: true })
}))

vi.mock('@/api/system', () => ({
  getMemoryStatus: (...args: unknown[]) => getMemoryStatusMock(...args)
}))

describe('HermesBotBrainTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    $profiles.set([
      {
        has_env: true,
        is_default: false,
        model: null,
        name: 'scout',
        path: '/home/user/.hermes/profiles/scout',
        provider: null,
        skill_count: 0
      }
    ])
    getProfileSoulMock.mockResolvedValue({ content: 'Be helpful.' })
    getMemoryStatusMock.mockResolvedValue({
      active: '',
      builtin_files: { memory: 12, user: 8 },
      providers: []
    })
    readBotTextFileMock.mockImplementation(async (path: string) => ({
      byteSize: 12,
      path,
      text: path.endsWith('USER.md') ? 'Prefers concise answers.' : 'Knows workspace layout.',
      truncated: false
    }))
    writeBotTextFileMock.mockResolvedValue({ ok: true })
    runPromptSizeCheckMock.mockResolvedValue({
      ok: true,
      output: 'SOUL.md: 310 tokens\nMEMORY.md: 95 tokens',
      running: false
    })
  })

  afterEach(() => {
    cleanup()
    $profiles.set([])
  })

  it('switches between MEMORY.md and USER.md and saves edits inline', async () => {
    render(<HermesBotBrainTab connectionId="local" onOpenFullSettings={vi.fn()} profile="scout" />)

    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }))

    const editor = await screen.findByLabelText('MEMORY.md editor')
    expect((editor as HTMLTextAreaElement).value).toBe('Knows workspace layout.')

    fireEvent.change(editor, { target: { value: 'Updated memory notes.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save MEMORY.md' }))

    await waitFor(() => {
      expect(writeBotTextFileMock).toHaveBeenCalledWith(
        '/home/user/.hermes/profiles/scout/memories/MEMORY.md',
        'Updated memory notes.',
        { connectionId: 'local', profile: 'scout' }
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /USER\.md/i }))

    const userEditor = await screen.findByLabelText('USER.md editor')
    expect((userEditor as HTMLTextAreaElement).value).toBe('Prefers concise answers.')
  })

  it('shows graceful empty state when a memory file does not exist yet', async () => {
    readBotTextFileMock.mockRejectedValueOnce(new Error('404 Not Found'))

    render(<HermesBotBrainTab connectionId="local" onOpenFullSettings={vi.fn()} profile="scout" />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }))

    expect(await screen.findByText('Not created yet — save to initialize.')).toBeTruthy()
  })

  it('runs prompt size check in the Prompt tab and renders token breakdown output', async () => {
    render(<HermesBotBrainTab connectionId="local" onOpenFullSettings={vi.fn()} profile="scout" />)

    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Analyze Prompt' }))

    expect(await screen.findByText(/SOUL\.md: 310 tokens/)).toBeTruthy()
    expect(runPromptSizeCheckMock).toHaveBeenCalledWith({ connectionId: 'local', profile: 'scout' })
  })
})
