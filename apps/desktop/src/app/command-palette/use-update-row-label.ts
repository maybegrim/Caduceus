import { useStore } from '@nanostores/react'
import { useMemo } from 'react'

import { useI18n } from '@/i18n'
import { rollbackSentence } from '@/lib/update-copy'
import { resolveVersionStatus } from '@/lib/version-status'
import { $cloudOwnsUpdates } from '@/store/cloud-updates'
import { $backendUpdateApply, $backendUpdateStatus, $desktopVersion } from '@/store/updates'

export function useUpdateRowLabel(): null | string {
  const { t } = useI18n()
  const desktopVersion = useStore($desktopVersion)
  const backendStatus = useStore($backendUpdateStatus)
  const backendApply = useStore($backendUpdateApply)
  const hidden = useStore($cloudOwnsUpdates).backend

  return useMemo(() => {
    if (hidden) {
      return null
    }

    return resolveVersionStatus({
      applying: backendApply.applying || backendApply.stage === 'restart',
      behind: backendStatus?.behind ?? 0,
      channel: backendStatus?.channel === 'stable' ? 'stable' : 'main',
      copy: t.shell.statusbar,
      latestTag: backendStatus?.latestTag,
      remote: true,
      rollback: rollbackSentence(backendStatus, t.settings.about.channel.rollbackBody),
      restarting: backendApply.stage === 'restart',
      sha: backendStatus?.currentSha?.slice(0, 7) ?? null,
      target: 'backend',
      updateAvailable: backendStatus?.updateAvailable,
      version: backendStatus?.currentVersion ?? desktopVersion?.backendVersion
    }).label
  }, [backendApply, backendStatus, desktopVersion?.backendVersion, hidden, t])
}
