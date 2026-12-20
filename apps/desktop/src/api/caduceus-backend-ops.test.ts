import { beforeEach, describe, expect, it, vi } from 'vitest'

const hermesApiMock = vi.fn()

vi.mock('./client', () => ({
  capabilityScoped: (scope?: { connectionId?: string; profile?: string }) => ({
    ...(scope?.connectionId ? { connectionId: scope.connectionId } : {}),
    ...(scope?.profile ? { profile: scope.profile } : {})
  }),
  hermesApi: (...args: unknown[]) => hermesApiMock(...args)
}))

import {
  addCredentialPoolEntry,
  createShellHook,
  deleteShellHook,
  getModelsAnalytics,
  getRawConfig,
  getSystemStats,
  listCheckpoints,
  listCredentialPool,
  listShellHooks,
  pruneCheckpoints,
  removeCredentialPoolEntry,
  updateRawConfig
} from './caduceus-backend-ops'

beforeEach(() => {
  hermesApiMock.mockReset()
  hermesApiMock.mockResolvedValue({ ok: true })
})

describe('caduceus-backend-ops API wrappers', () => {
  it('calls read endpoints with scoped profile params', async () => {
    const scope = { connectionId: 'local', profile: 'scout' }

    await getModelsAnalytics(30, scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/analytics/models?days=30',
      profile: 'scout'
    })

    await getSystemStats(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/system/stats',
      profile: 'scout'
    })

    await listShellHooks(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/ops/hooks',
      profile: 'scout'
    })

    await listCheckpoints(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/ops/checkpoints',
      profile: 'scout'
    })

    await listCredentialPool(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/credentials/pool',
      profile: 'scout'
    })

    await getRawConfig(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      connectionId: 'local',
      path: '/api/config/raw',
      profile: 'scout'
    })
  })

  it('calls mutating endpoints with expected HTTP methods and payloads', async () => {
    const scope = { profile: 'scout' }

    await createShellHook({ event: 'post_turn', command: 'echo ok', approve: true }, scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: { approve: true, command: 'echo ok', event: 'post_turn' },
      method: 'POST',
      path: '/api/ops/hooks',
      profile: 'scout'
    })

    await deleteShellHook({ event: 'post_turn', command: 'echo ok' }, scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: { command: 'echo ok', event: 'post_turn' },
      method: 'DELETE',
      path: '/api/ops/hooks',
      profile: 'scout'
    })

    await pruneCheckpoints(scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: {},
      method: 'POST',
      path: '/api/ops/checkpoints/prune',
      profile: 'scout'
    })

    await addCredentialPoolEntry({ provider: 'openai', api_key: 'sk-test', label: 'backup' }, scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: { api_key: 'sk-test', label: 'backup', provider: 'openai' },
      method: 'POST',
      path: '/api/credentials/pool',
      profile: 'scout'
    })

    await removeCredentialPoolEntry('openai', 2, scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      method: 'DELETE',
      path: '/api/credentials/pool/openai/2',
      profile: 'scout'
    })

    await updateRawConfig('model: test\n', scope)
    expect(hermesApiMock).toHaveBeenLastCalledWith({
      body: { profile: 'scout', yaml_text: 'model: test\n' },
      method: 'PUT',
      path: '/api/config/raw',
      profile: 'scout'
    })
  })
})
