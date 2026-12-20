import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSystemStats: vi.fn(),
  listShellHooks: vi.fn(),
  createShellHook: vi.fn(),
  deleteShellHook: vi.fn(),
  listCheckpoints: vi.fn(),
  pruneCheckpoints: vi.fn(),
  listCredentialPool: vi.fn(),
  addCredentialPoolEntry: vi.fn(),
  removeCredentialPoolEntry: vi.fn(),
  getRawConfig: vi.fn(),
  updateRawConfig: vi.fn()
}))

vi.mock('@/api/caduceus-backend-ops', () => mocks)

import { $shellChoice } from '@/store/shell-variant'

import { CaduceusBackendControls } from './caduceus-backend-controls'

beforeEach(() => {
  $shellChoice.set(true)
  mocks.getSystemStats.mockResolvedValue({
    arch: 'x64',
    cpu_count: 8,
    cpu_percent: 12.5,
    disk: { free: 100 * 1024 ** 3, percent: 50, total: 200 * 1024 ** 3, used: 100 * 1024 ** 3 },
    hermes_version: '1.2.3',
    memory: { available: 8 * 1024 ** 3, percent: 50, total: 16 * 1024 ** 3, used: 8 * 1024 ** 3 },
    process: { num_threads: 12, pid: 1234, rss: 256 * 1024 ** 2 },
    python_version: '3.12.0',
    system: 'Windows',
    uptime_seconds: 90000
  })
  mocks.listShellHooks.mockResolvedValue({
    hooks: [{ allowed: true, command: 'echo done', event: 'post_turn', executable: true }],
    valid_events: ['post_turn', 'pre_tool']
  })
  mocks.createShellHook.mockResolvedValue({ approved: true, command: 'echo hi', event: 'post_turn', ok: true })
  mocks.deleteShellHook.mockResolvedValue({ ok: true })
  mocks.listCheckpoints.mockResolvedValue({
    sessions: [{ bytes: 4096, files: 2, session: 'sess-1' }],
    total_bytes: 4096
  })
  mocks.pruneCheckpoints.mockResolvedValue({ ok: true })
  mocks.listCredentialPool.mockResolvedValue({
    providers: [
      {
        entries: [{ index: 1, label: 'primary', last_status: 'ok', request_count: 4, token_preview: 'sk-...1234' }],
        provider: 'openai'
      }
    ]
  })
  mocks.addCredentialPoolEntry.mockResolvedValue({ count: 2, ok: true, provider: 'openai' })
  mocks.removeCredentialPoolEntry.mockResolvedValue({ ok: true })
  mocks.getRawConfig.mockResolvedValue({ path: '/tmp/config.yaml', yaml: 'model: alpha\n' })
  mocks.updateRawConfig.mockResolvedValue({ ok: true })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CaduceusBackendControls', () => {
  it('renders host system stats and lazy-loads hooks, checkpoints, credential pool, and raw config', async () => {
    render(<CaduceusBackendControls />)

    await waitFor(() => {
      expect(screen.getByText('v1.2.3')).toBeTruthy()
      expect(screen.getByText('Windows x64')).toBeTruthy()
      expect(screen.getByText('3.12.0')).toBeTruthy()
      expect(screen.getByText('12.5% (8c)')).toBeTruthy()
    })

    expect(mocks.listShellHooks).not.toHaveBeenCalled()
    expect(mocks.listCheckpoints).not.toHaveBeenCalled()
    expect(mocks.listCredentialPool).not.toHaveBeenCalled()
    expect(mocks.getRawConfig).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Lifecycle Hooks'))
    await waitFor(() => expect(screen.getByText('echo done')).toBeTruthy())

    fireEvent.click(screen.getByText('Checkpoints'))
    await waitFor(() => expect(screen.getByText('4.00 KB')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Prune Checkpoints' }))
    await waitFor(() => expect(mocks.pruneCheckpoints).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByText('API Credential Pool'))
    await waitFor(() => expect(screen.getByText('sk-...1234')).toBeTruthy())

    fireEvent.click(screen.getByText('Raw config.yaml'))
    const editor = (await screen.findByLabelText('Raw config.yaml editor')) as HTMLTextAreaElement
    expect(editor.value).toBe('model: alpha\n')
    fireEvent.change(editor, { target: { value: 'model: beta\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save config.yaml' }))
    await waitFor(() => expect(mocks.updateRawConfig).toHaveBeenCalledWith('model: beta\n', expect.any(Object)))
  })
})
