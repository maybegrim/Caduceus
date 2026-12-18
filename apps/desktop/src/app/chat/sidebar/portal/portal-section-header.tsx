import type { ReactNode } from 'react'

import { RowButton } from '@/components/ui/row-button'
import { ChevronDown, FolderOpen } from '@/lib/icons'

interface PortalSectionHeaderProps {
  label: string
  open?: boolean
  onToggle?: () => void
  count?: number
  action?: ReactNode
  folder?: boolean
}

export function PortalSectionHeader({ label, open, onToggle, count, action, folder }: PortalSectionHeaderProps) {
  const trailing = (
    <>
      {onToggle && <ChevronDown aria-hidden className="portal-section-chevron" />}
      {count !== undefined && count > 0 && (
        <span aria-hidden className="portal-section-count">
          {count}
        </span>
      )}
    </>
  )

  return (
    <div className="portal-section-header" data-folder={folder ? 'true' : undefined} data-slot="sidebar-section-label">
      {onToggle ? (
        <RowButton aria-expanded={open} className="portal-section-title" onClick={onToggle}>
          <FolderOpen aria-hidden className="hb-folder-icon" />
          <span className="portal-section-label">{label}</span>
          {trailing}
        </RowButton>
      ) : (
        <span className="portal-section-title">
          <FolderOpen aria-hidden className="hb-folder-icon" />
          <span className="portal-section-label">{label}</span>
          {trailing}
        </span>
      )}
      {action}
    </div>
  )
}
