import { useStore } from '@nanostores/react'
import { type ReactElement, useEffect } from 'react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { UpdateStatusCard, VersionHero } from '@/components/update-status'
import { hasVersionDetailRows, VersionDetails } from '@/components/version-details'
import type { DesktopVersionInfo } from '@/global'
import { useI18n } from '@/i18n'
import { AlertTriangle, CheckCircle2, Download, ExternalLink, Loader2, RefreshCw } from '@/lib/icons'
import { cn } from '@/lib/utils'
import {
  $caduceusAppUpdate,
  $caduceusBackendUpdate,
  checkCaduceusAppUpdate,
  checkCaduceusBackendUpdate,
  installCaduceusAppUpdate,
  refreshCaduceusAppUpdateStatus,
  refreshCaduceusBackendUpdateStatus
} from '@/store/caduceus-app-updates'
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

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function openExternalUrl(url: string): void {
  if (window.hermesDesktop?.openExternal) {
    void window.hermesDesktop.openExternal(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

function HermesBackendReleaseNotice(): ReactElement | null {
  const backendStatus = useStore($backendUpdateStatus)
  const backendRelease = useStore($caduceusBackendUpdate)

  if (
    backendRelease.state !== 'available' ||
    !backendRelease.latestVersion ||
    (backendStatus?.supported && !backendStatus.error)
  ) {
    return null
  }

  return (
    <div
      className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground"
      data-testid="caduceus-backend-release-card"
    >
      <div className="space-y-1.5">
        <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Download className="size-3.5 shrink-0 text-primary" />
          Hermes Agent v{backendRelease.latestVersion} is available
        </p>
        {backendRelease.currentVersion && (
          <p className="font-mono text-[11px] text-muted-foreground">
            v{backendRelease.currentVersion} → v{backendRelease.latestVersion}
          </p>
        )}
        {backendRelease.notes && (
          <p className="line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">{backendRelease.notes}</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={() => openExternalUrl(backendRelease.releaseUrl)} size="sm">
          <ExternalLink className="size-3" />
          Download Release
        </Button>
        <Button onClick={() => void checkCaduceusBackendUpdate()} size="sm" variant="textStrong">
          <RefreshCw className="size-3" />
          Check again
        </Button>
      </div>
    </div>
  )
}

function CaduceusFrontendCard(): ReactElement {
  const appUpdate = useStore($caduceusAppUpdate)
  const checking = appUpdate.state === 'checking'
  const busy = checking || appUpdate.state === 'downloading' || appUpdate.state === 'installing'
  const downloaded = appUpdate.downloadedBytes ?? 0
  const total = appUpdate.totalBytes ?? 0
  const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null

  return (
    <div
      className={cn(
        'rounded-xl border px-4 py-3 text-sm',
        appUpdate.state === 'available' && 'border-primary/30 bg-primary/5 text-foreground',
        appUpdate.state === 'error' && 'border-destructive/35 bg-destructive/5 text-destructive',
        appUpdate.state !== 'available' &&
          appUpdate.state !== 'error' &&
          'border-border/70 bg-muted/20 text-foreground'
      )}
      data-testid="caduceus-frontend-update-card"
    >
      <div className="flex items-start gap-3">
        <img
          alt="Caduceus"
          className="mt-0.5 size-9 shrink-0 rounded-lg border border-border/60 object-cover"
          src="/apple-touch-icon.png"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-foreground">
              {appUpdate.currentVersion ? `Caduceus v${appUpdate.currentVersion}` : 'Caduceus'}
            </p>
            <span className="text-xs text-muted-foreground">maybegrim/Caduceus</span>
          </div>

          {appUpdate.state === 'up-to-date' && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <CheckCircle2 className="size-3.5 shrink-0 text-ds-success" />
              Caduceus is up to date.
            </p>
          )}

          {appUpdate.state === 'idle' && (
            <p className="mt-1 text-xs text-muted-foreground">Check GitHub Releases for new Caduceus desktop builds.</p>
          )}

          {appUpdate.state === 'checking' && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
              Checking for updates…
            </p>
          )}

          {appUpdate.state === 'available' && (
            <div className="mt-1 space-y-1.5">
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Download className="size-3.5 shrink-0 text-primary" />
                Caduceus v{appUpdate.latestVersion} is ready
              </p>
              {appUpdate.notes && (
                <p className="line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">{appUpdate.notes}</p>
              )}
            </div>
          )}

          {(appUpdate.state === 'downloading' || appUpdate.state === 'installing') && (
            <div className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {appUpdate.state === 'installing' ? 'Installing and restarting...' : 'Downloading update…'}
                </span>
                <span>
                  {percent !== null
                    ? `${percent}%`
                    : downloaded > 0
                      ? formatMegabytes(downloaded)
                      : ''}
                </span>
              </div>
              <Progress value={appUpdate.state === 'installing' ? 100 : (percent ?? 25)} />
            </div>
          )}

          {appUpdate.state === 'error' && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-destructive">
              <AlertTriangle className="size-3.5 shrink-0" />
              {appUpdate.error || 'Could not check for Caduceus updates.'}
            </p>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {appUpdate.state === 'available' && (
          <Button disabled={busy} onClick={() => void installCaduceusAppUpdate()} size="sm">
            <Download className="size-3" />
            Update &amp; Restart
          </Button>
        )}

        <Button
          disabled={busy}
          onClick={() => void checkCaduceusAppUpdate()}
          size="sm"
          variant="textStrong"
        >
          {checking ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
          {appUpdate.state === 'error' ? 'Retry' : checking ? 'Checking…' : 'Check now'}
        </Button>

        <Button asChild className="ml-auto" size="sm" variant="text">
          <a
            href={appUpdate.releaseUrl}
            onClick={event => {
              if (window.hermesDesktop?.openExternal) {
                event.preventDefault()
                void window.hermesDesktop.openExternal(appUpdate.releaseUrl)
              }
            }}
            rel="noreferrer"
            target="_blank"
          >
            <ExternalLink className="size-3" />
            View Releases
          </a>
        </Button>
      </div>
    </div>
  )
}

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
    void refreshCaduceusAppUpdateStatus()

    if (showBackend) {
      void checkBackendUpdates()
      void refreshCaduceusBackendUpdateStatus()
    }
  }, [connection, showBackend])

  if (redesign) {
    return <RedesignAbout showBackend={showBackend} version={version} />
  }

  return (
    <SettingsContent>
      <div className="mx-auto mt-4 w-full max-w-2xl space-y-6">
        <div>
          <SectionHeading icon={Download} title="Caduceus Frontend" />
          <CaduceusFrontendCard />
        </div>
        <div>
          <VersionHero target="backend" version={version} />
          {showBackend && (
            <>
              <SectionHeading icon={RefreshCw} title="Hermes Backend" />
              <div className="grid gap-3" id={settingElementId(SETTING_IDS.about.updates)}>
                <UpdateStatusCard target="backend" version={version} />
                <HermesBackendReleaseNotice />
                <UpdateChannelRow target="backend" />
              </div>
            </>
          )}
          {version && <VersionDetails target="backend" version={version} />}
        </div>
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
        <SettingsGroup title="Caduceus Frontend">
          <CaduceusFrontendCard />
        </SettingsGroup>

        <VersionHero target="backend" version={version} />
        {showBackend && (
          <SettingsGroup id={settingElementId(SETTING_IDS.about.updates)} title="Hermes Backend">
            <div className="grid gap-3">
              <UpdateStatusCard target="backend" version={version} />
              <HermesBackendReleaseNotice />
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
