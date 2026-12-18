/**
 * Whether this window has an update to tell the person about, for the target it would install (the
 * same choice as the palette's Update row): one derivation for every surface that signals it (the
 * rail's update row, the notifications tray). Null when there is nothing to say, so a surface that
 * reads it adds no chrome while the install is current. Hermes Cloud updates its own agents.
 */

import { computed } from 'nanostores'

import { windowPrimaryRowId } from '@/app/gateway/hooks/cloud-primary'
import type { DesktopUpdateStage } from '@/global'
import { $cloudOwnsUpdates } from '@/store/cloud-updates'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import { $activeConnectionId } from '@/store/connections'
import { $primaryGatewayRoute } from '@/store/gateway-primary-route'
import { $machinesBehind, type MachineBehind } from '@/store/machine-versions'
import { $backendUpdateApply, $backendUpdateStatus, type UpdateTarget } from '@/store/updates'

export type UpdateSignal =
  | { phase: 'available'; target: UpdateTarget; news: string }
  | { phase: 'available'; target: 'machines'; news: string; machines: readonly MachineBehind[] }
  | { phase: 'ready'; target: UpdateTarget; news: string }
  | { phase: 'installing'; target: UpdateTarget; stage: DesktopUpdateStage }

const $windowUpdateSignal = computed(
  [$cloudOwnsUpdates, $backendUpdateStatus, $backendUpdateApply],
  (cloudOwns, backend, backendApply): null | UpdateSignal => {
    const target: UpdateTarget = 'backend'

    if (cloudOwns.backend) {
      return null
    }

    if (backendApply.applying || backendApply.stage === 'restart') {
      return { phase: 'installing', stage: backendApply.stage, target }
    }

    if (!backend?.supported || backend.error) {
      return null
    }

    if (!((backend.behind ?? 0) > 0 || backend.updateAvailable)) {
      return null
    }

    const news = backend.targetSha ?? backend.latestTag ?? 'available'

    return { news, phase: 'available', target }
  }
)

/** The other saved machines an update waits on: never the window's own, which its own check speaks for. */
const $otherMachinesBehind = computed(
  [$machinesBehind, $activeConnectionId, $connectionsRegistry, $primaryGatewayRoute],
  (behind, active, registry, route) => {
    const own = active ?? windowPrimaryRowId(registry, route) ?? 'local'

    return behind.filter(machine => machine.id !== own)
  }
)

/** The window's own update first (it carries the install itself); otherwise any other machine's. */
export const $updateSignal = computed(
  [$windowUpdateSignal, $otherMachinesBehind],
  (own, machines): null | UpdateSignal => {
    if (own || machines.length === 0) {
      return own
    }

    return {
      machines,
      news: `machines:${machines.map(machine => `${machine.id}@${machine.target ?? '?'}`).join(',')}`,
      phase: 'available',
      target: 'machines'
    }
  }
)
