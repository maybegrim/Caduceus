import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HermesBotBrainTab } from './hermesbot-bot-brain-tab'

const mocks = vi.hoisted(() => ({
  getMemoryStatus: vi.fn(),
  getProfileSoul: vi.fn(),
  getSkills: vi.fn(),
  notify: vi.fn(),
  notifyError: vi.fn(),
  setSkillEnabled: vi.fn(),
  updateProfileSoul: vi.fn()
}))

vi.mock('@/api/profiles', () => ({
  getProfileSoul: (...args: unknown[]) => mocks.getProfileSoul(...args),
  updateProfileSoul: (...args: unknown[]) => mocks.updateProfileSoul(...args)
}))

vi.mock('@/api/skills', () => ({
  getSkills: (...args: unknown[]) => mocks.getSkills(...args),
  setSkillEnabled: (...args: unknown[]) => mocks.setSkillEnabled(...args)
}))

vi.mock('@/api/system', () => ({
  getMemoryStatus: (...args: unknown[]) => mocks.getMemoryStatus(...args)
}))

vi.mock('@/store/notifications', () => ({
  notify: (...args: unknown[]) => mocks.notify(...args),
  notifyError: (...args: unknown[]) => mocks.notifyError(...args)
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getProfileSoul.mockResolvedValue({ content: 'Be crisp and helpful.', exists: true })
  mocks.updateProfileSoul.mockResolvedValue({ ok: true })
  mocks.getSkills.mockResolvedValue([
    { category: 'dev', description: 'Run code checks', enabled: true, name: 'code-review' },
    { category: 'ops', description: 'Inspect deployments', enabled: false, name: 'deploy-audit' }
  ])
  mocks.setSkillEnabled.mockResolvedValue({ enabled: false, name: 'code-review', ok: true })
  mocks.getMemoryStatus.mockResolvedValue({
    active: '',
    builtin_files: { memory: 420, user: 180 },
    providers: [{ available: true, configured: false, description: 'External memory', name: 'local-store', status: 'ready' }]
  })
})

afterEach(() => {
  cleanup()
})

describe('HermesBotBrainTab', () => {
  it('loads and saves SOUL.md with dirty state feedback', async () => {
    render(<HermesBotBrainTab connectionId="local" onOpenFullSettings={vi.fn()} profile="atlas" />)

    const editor = (await screen.findByLabelText('SOUL.md editor')) as HTMLTextAreaElement
    expect(editor.value).toBe('Be crisp and helpful.')
    expect(screen.queryByText('Unsaved changes')).toBeNull()

    fireEvent.change(editor, { target: { value: 'Be concise and architectural.' } })
    expect(screen.getByText('Unsaved changes')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save SOUL.md' }))

    await waitFor(() => {
      expect(mocks.updateProfileSoul).toHaveBeenCalledWith(
        'atlas',
        'Be concise and architectural.',
        { connectionId: 'local', profile: 'atlas' }
      )
    })
    expect(mocks.notify).toHaveBeenCalledWith({ kind: 'success', message: 'Saved SOUL.md' })
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('loads, filters, and toggles bot skills', async () => {
    render(<HermesBotBrainTab connectionId={null} onOpenFullSettings={vi.fn()} profile="atlas" />)

    fireEvent.click(screen.getByRole('tab', { name: 'Skills' }))

    expect(await screen.findByText('code-review')).toBeTruthy()
    expect(screen.getByText('deploy-audit')).toBeTruthy()

    const toggle = screen.getByRole('switch', { name: 'Toggle code-review' })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(mocks.setSkillEnabled).toHaveBeenCalledWith('code-review', false, { profile: 'atlas' })
    })

    fireEvent.change(screen.getByLabelText('Filter skills'), { target: { value: 'deploy' } })
    expect(screen.queryByText('code-review')).toBeNull()
    expect(screen.getByText('deploy-audit')).toBeTruthy()
  })

  it('renders memory status and opens full agent settings', async () => {
    const onOpenFullSettings = vi.fn()
    render(<HermesBotBrainTab connectionId={null} onOpenFullSettings={onOpenFullSettings} profile="atlas" />)

    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }))

    expect(await screen.findByText('Built-in memory')).toBeTruthy()
    expect(screen.getByText('420 chars')).toBeTruthy()
    expect(screen.getByText('180 chars')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Open full agent settings' }))
    expect(onOpenFullSettings).toHaveBeenCalledTimes(1)
  })

  it('handles graceful error and empty states', async () => {
    mocks.getProfileSoul.mockRejectedValueOnce(new Error('Gateway unreachable'))
    mocks.getSkills.mockResolvedValueOnce([])

    render(<HermesBotBrainTab connectionId={null} onOpenFullSettings={vi.fn()} profile="atlas" />)

    expect(await screen.findByText('Gateway unreachable')).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Skills' }))
    expect(await screen.findByText('No skills installed for this bot yet.')).toBeTruthy()
  })
})
