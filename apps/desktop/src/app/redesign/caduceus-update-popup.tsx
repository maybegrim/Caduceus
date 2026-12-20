import { useStore } from '@nanostores/react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router'

import { SETTINGS_ROUTE } from '@/app/routes'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { AlertTriangle, Download, ExternalLink, RefreshCw, X } from '@/lib/icons'
import { cn } from '@/lib/utils'
import {
  $caduceusAppUpdate,
  $caduceusBackendUpdate,
  $caduceusBackendUpdateDismissedKey,
  $caduceusGatewayRestart,
  $caduceusStaleRestartDismissed,
  $caduceusUpdateDismissedVersion,
  $caduceusUpdateInstallAttempted,
  dismissCaduceusBackendUpdatePopup,
  dismissCaduceusStaleRestartPopup,
  dismissCaduceusUpdatePopup,
  installCaduceusAppUpdate,
  resolveBackendPopupUpdate,
  restartCaduceusGateway
} from '@/store/caduceus-app-updates'
import { $backendUpdateApply, $backendUpdateStatus, openUpdateOverlayFor } from '@/store/updates'

function openExternalUrl(url: string): void {
  if (window.hermesDesktop?.openExternal) {
    void window.hermesDesktop.openExternal(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

export function CaduceusUpdatePopup(): ReactElement | null {
  const navigate = useNavigate()
  const update = useStore($caduceusAppUpdate)
  const dismissedVersion = useStore($caduceusUpdateDismissedVersion)
  const installAttempted = useStore($caduceusUpdateInstallAttempted)
  const backendNativeStatus = useStore($backendUpdateStatus)
  const backendApply = useStore($backendUpdateApply)
  const backendReleaseStatus = useStore($caduceusBackendUpdate)
  const dismissedBackendKey = useStore($caduceusBackendUpdateDismissedKey)
  const gatewayRestart = useStore($caduceusGatewayRestart)
  const staleRestartDismissed = useStore($caduceusStaleRestartDismissed)

  const isDownloading = update.state === 'downloading'
  const isInstalling = update.state === 'installing'
  const isAvailable =
    update.state === 'available' &&
    Boolean(update.latestVersion) &&
    update.latestVersion !== dismissedVersion
  const isInstallError = update.state === 'error' && installAttempted
  const showFrontend = isAvailable || isDownloading || isInstalling || isInstallError

  const showStaleRestart = Boolean(
    (gatewayRestart.staleRestartRequired || gatewayRestart.restarting) && !staleRestartDismissed
  )
  const resolvedBackend = resolveBackendPopupUpdate(backendNativeStatus, backendReleaseStatus)
  const showBackend = Boolean(
    resolvedBackend &&
      !backendApply.applying &&
      resolvedBackend.key !== dismissedBackendKey &&
      !showStaleRestart
  )

  if (!showFrontend && !showBackend && !showStaleRestart) {
    return null
  }

  const downloaded = update.downloadedBytes ?? 0
  const total = update.totalBytes ?? 0
  const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null

  return (
    <aside
      aria-live="polite"
      className="fixed bottom-3.5 left-[62px] z-50 w-[288px] rounded-[var(--portal-radius-surface,8px)] border border-(--portal-stroke-hairline) bg-(--portal-surface-elevated) p-3 text-(--portal-text-primary) shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-150"
      data-slot="caduceus-update-popup"
      data-state={showFrontend ? update.state : 'available'}
    >
      {showFrontend && (
        <div data-slot="caduceus-frontend-update-section">
          {isAvailable && (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 animate-pulse rounded-full bg-(--portal-text-brand)"
                  />
                  <span className="truncate text-xs font-semibold text-(--portal-text-primary)">
                    Caduceus v{update.latestVersion}
                  </span>
                </div>
                <button
                  aria-label="Dismiss update notification"
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-[var(--portal-radius-control,6px)] text-(--portal-text-tertiary) transition-colors hover:bg-(--portal-surface-control-hover) hover:text-(--portal-text-primary)"
                  onClick={() => {
                    if (update.latestVersion) {
                      dismissCaduceusUpdatePopup(update.latestVersion)
                    }
                  }}
                  type="button"
                >
                  <X className="size-3.5" />
                </button>
              </div>

              <div className="space-y-0.5">
                <p className="text-xs text-(--portal-text-secondary)">Frontend update ready</p>
                <p className="font-mono text-[11px] text-(--portal-text-tertiary)">
                  {update.currentVersion
                    ? `v${update.currentVersion} → v${update.latestVersion}`
                    : `v${update.latestVersion}`}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <Button
                  className="flex-1"
                  onClick={() => void installCaduceusAppUpdate()}
                  size="sm"
                >
                  <Download className="size-3" />
                  Update &amp; Restart
                </Button>
                <Button
                  onClick={() => void navigate(`${SETTINGS_ROUTE}?tab=about`)}
                  size="sm"
                  variant="ghost"
                >
                  Details
                </Button>
              </div>
            </div>
          )}

          {(isDownloading || isInstalling) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-(--portal-text-primary)">
                  {isInstalling
                    ? 'Installing & restarting…'
                    : update.latestVersion
                      ? `Downloading v${update.latestVersion}…`
                      : 'Downloading update…'}
                </span>
                {isDownloading && percent !== null && (
                  <span className="shrink-0 font-mono text-[11px] text-(--portal-text-tertiary)">
                    {percent}%
                  </span>
                )}
              </div>
              <Progress value={isInstalling ? 100 : (percent ?? 25)} />
            </div>
          )}

          {isInstallError && (
            <div className="space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-(--portal-text-primary)">Update failed</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-(--portal-text-tertiary)">
                    {update.error || 'Could not install the Caduceus update.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  className="flex-1"
                  onClick={() => void installCaduceusAppUpdate()}
                  size="sm"
                >
                  <RefreshCw className="size-3" />
                  Retry
                </Button>
                <Button
                  onClick={() => {
                    $caduceusUpdateInstallAttempted.set(false)
                    if (update.latestVersion) {
                      dismissCaduceusUpdatePopup(update.latestVersion)
                    }
                  }}
                  size="sm"
                  variant="ghost"
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {showBackend && resolvedBackend && (
        <div
          className={cn(
            'space-y-2.5',
            showFrontend && 'mt-2.5 border-t border-(--portal-stroke-hairline) pt-2.5'
          )}
          data-slot="caduceus-backend-update-section"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden
                className="size-2 shrink-0 animate-pulse rounded-full bg-(--portal-text-brand)"
              />
              <span className="truncate text-xs font-semibold text-(--portal-text-primary)">
                {resolvedBackend.latestVersion
                  ? `Hermes Backend v${resolvedBackend.latestVersion}`
                  : 'Hermes Backend Update'}
              </span>
            </div>
            <button
              aria-label="Dismiss backend update notification"
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-[var(--portal-radius-control,6px)] text-(--portal-text-tertiary) transition-colors hover:bg-(--portal-surface-control-hover) hover:text-(--portal-text-primary)"
              onClick={() => dismissCaduceusBackendUpdatePopup(resolvedBackend.key)}
              type="button"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="space-y-0.5">
            <p className="text-xs text-(--portal-text-secondary)">Backend update ready</p>
            <p className="font-mono text-[11px] text-(--portal-text-tertiary)">
              {resolvedBackend.currentVersion && resolvedBackend.latestVersion
                ? `v${resolvedBackend.currentVersion} → v${resolvedBackend.latestVersion}`
                : resolvedBackend.behind && resolvedBackend.behind > 0
                  ? `${resolvedBackend.behind} commits behind`
                  : 'New version available'}
            </p>
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            {resolvedBackend.canApply ? (
              <Button
                className="flex-1"
                onClick={() => openUpdateOverlayFor('backend')}
                size="sm"
              >
                <Download className="size-3" />
                Update Backend
              </Button>
            ) : (
              <Button
                className="flex-1"
                onClick={() => openExternalUrl(resolvedBackend.releaseUrl)}
                size="sm"
              >
                <ExternalLink className="size-3" />
                Download Update
              </Button>
            )}
            <Button
              onClick={() => void navigate(`${SETTINGS_ROUTE}?tab=about`)}
              size="sm"
              variant="ghost"
            >
              Details
            </Button>
          </div>
        </div>
      )}

      {showStaleRestart && (
        <div
          className={cn(
            'space-y-2.5',
            (showFrontend || showBackend) && 'mt-2.5 border-t border-(--portal-stroke-hairline) pt-2.5'
          )}
          data-slot="caduceus-stale-restart-section"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="size-3.5 shrink-0 text-amber-400" />
              <span className="truncate text-xs font-semibold text-(--portal-text-primary)">
                Hermes Backend Restart Needed
              </span>
            </div>
            <button
              aria-label="Dismiss backend restart notification"
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-[var(--portal-radius-control,6px)] text-(--portal-text-tertiary) transition-colors hover:bg-(--portal-surface-control-hover) hover:text-(--portal-text-primary) disabled:opacity-40"
              disabled={gatewayRestart.restarting}
              onClick={() => dismissCaduceusStaleRestartPopup()}
              type="button"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="space-y-0.5">
            <p className="text-xs text-(--portal-text-secondary)">
              Hermes updated on disk, but a live session blocked automatic restart.
            </p>
            {gatewayRestart.staleRestartDetail && (
              <p className="line-clamp-2 text-[11px] text-(--portal-text-tertiary)">
                {gatewayRestart.staleRestartDetail}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            {gatewayRestart.restarting ? (
              <Button className="flex-1" disabled size="sm">
                <RefreshCw className="size-3 animate-spin" />
                Restarting…
              </Button>
            ) : gatewayRestart.forceSuggested ? (
              <>
                <Button
                  className="flex-1"
                  onClick={() => void restartCaduceusGateway(true)}
                  size="sm"
                  variant="destructive"
                >
                  <RefreshCw className="size-3" />
                  Force Restart
                </Button>
                <Button
                  onClick={() => void restartCaduceusGateway(false)}
                  size="sm"
                  variant="ghost"
                >
                  Try Again
                </Button>
              </>
            ) : (
              <>
                <Button
                  className="flex-1"
                  onClick={() => void restartCaduceusGateway(false)}
                  size="sm"
                >
                  <RefreshCw className="size-3" />
                  Restart Backend
                </Button>
                <Button
                  onClick={() => void restartCaduceusGateway(true)}
                  size="sm"
                  title="Interrupt active session and restart"
                  variant="ghost"
                >
                  Force
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}
