import { useStore } from '@nanostores/react'
import { type ReactElement, useEffect } from 'react'

import { UpdateStatusCard, VersionHero } from '@/components/update-status'
import { hasVersionDetailRows, VersionDetails } from '@/components/version-details'
import type { DesktopVersionInfo } from '@/global'
import { useI18n } from '@/i18n'
import { RefreshCw } from '@/lib/icons'
import { $cloudOwnsUpdates } from '@/store/cloud-updates'
import { $connection } from '@/store/session'
import { usePortalShell } from '@/store/shell-variant'
import {
  $backendUpdateStatus,
  $desktopVersion,
  checkBackendUpdates,
  refreshDesktopVersion
} from '@/store/updates'
import { sourceUpdateChannel, sourceUpdateTrack } from '@/store/updates-channel'

import { SectionHeading, SettingsContent } from './primitives'
import {
  SettingsCard,
  SettingsDisclosure,
  SettingsGroup,
  SettingsOverview,
  SettingsPageDescription
} from './settings-card'
import { SETTING_IDS, settingElementId } from './settings-manifest'
import { useSettingsPagesCopy } from './settings-pages-copy'
import { UpdateChannelRow } from './update-channel-row'
import { useSettingDeepLink } from './use-setting-deep-link'

interface AboutSettingsProps {
  subpage?: string
}

export function AboutSettings({ subpage }: AboutSettingsProps = {}): ReactElement {
  useSettingDeepLink('about', page => subpage === undefined || page === subpage)

  return <BackendUpdatesSettings />
}

function BackendUpdatesSettings(): ReactElement {
  const { t } = useI18n()
  const redesign = usePortalShell()
  const version = useStore($desktopVersion)
  const connection = useStore($connection)
  const cloudOwned = useStore($cloudOwnsUpdates)
  const showBackend = !cloudOwned.backend

  useEffect((): void => {
    void refreshDesktopVersion()

    if (showBackend) {
      void checkBackendUpdates()
    }
  }, [connection, showBackend])

  if (redesign) {
    return <RedesignAbout showBackend={showBackend} version={version} />
  }

  return (
    <SettingsContent>
      <VersionHero target="backend" version={version} />
      <div className="mx-auto mt-4 w-full max-w-2xl">
        {showBackend && (
          <>
            <SectionHeading icon={RefreshCw} title="Hermes Backend Updates" />
            <div className="grid gap-3" id={settingElementId(SETTING_IDS.about.updates)}>
              <UpdateStatusCard target="backend" version={version} />
              <UpdateChannelRow target="backend" />
            </div>
          </>
        )}
        {version && <VersionDetails target="backend" version={version} />}
      </div>
    </SettingsContent>
  )
}

interface RedesignAboutProps {
  showBackend: boolean
  version: DesktopVersionInfo | null
}

function RedesignAbout({ showBackend, version }: RedesignAboutProps): ReactElement {
  const { t } = useI18n()
  const pages = useSettingsPagesCopy()
  const backendStatus = useStore($backendUpdateStatus)
  const track = sourceUpdateTrack(backendStatus, 'backend')
  const hasBackendChannel = showBackend && sourceUpdateChannel(backendStatus, 'backend') !== null
  const showDetails = Boolean(
    version && hasVersionDetailRows(version, { channel: Boolean(track), showVersions: false })
  )

  return (
    <SettingsContent>
      <SettingsPageDescription>{pages.intro.about}</SettingsPageDescription>
      <SettingsOverview>
        <VersionHero target="backend" version={version} />
        {showBackend && (
          <SettingsGroup id={settingElementId(SETTING_IDS.about.updates)} title="Hermes Backend Updates">
            <div className="grid gap-3">
              <UpdateStatusCard target="backend" version={version} />
              {hasBackendChannel && (
                <SettingsCard>
                  <UpdateChannelRow target="backend" />
                </SettingsCard>
              )}
            </div>
          </SettingsGroup>
        )}
        {showDetails && version && (
          <SettingsDisclosure description={pages.about.detailsDesc} title={t.settings.sections.advanced}>
            <VersionDetails showVersions={false} target="backend" version={version} />
          </SettingsDisclosure>
        )}
      </SettingsOverview>
    </SettingsContent>
  )
}
