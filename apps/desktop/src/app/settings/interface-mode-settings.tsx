import { useStore } from '@nanostores/react'
import { createContext } from 'react'

import { SegmentedControl } from '@/components/ui/segmented-control'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { $interfaceMode, INTERFACE_MODES, selectInterfaceMode } from '@/store/interface-mode'

import { ListRow } from './primitives'
import { settingElementId } from './settings-manifest'

interface InterfaceModeFeedbackState {
  showFeedback: boolean
  setShowFeedback: (show: boolean) => void
}

export const InterfaceModeFeedbackContext = createContext<InterfaceModeFeedbackState | null>(null)

export function RedesignedInterfaceToggle() {
  return null
}

export function InterfaceModeSettings(_props: { includeShellToggle?: boolean } = {}) {
  const { t } = useI18n()
  const mode = useStore($interfaceMode)

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            selectInterfaceMode(id)
          }}
          options={INTERFACE_MODES.map(id => ({ id, label: t.interfaceMode[id].label }))}
          value={mode}
        />
      }
      description={t.interfaceMode.hint}
      id={settingElementId('appearance.interface-mode')}
      title={t.interfaceMode.title}
    />
  )
}
