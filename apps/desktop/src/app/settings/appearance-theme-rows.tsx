import './appearance-thumbnails.css'

import { type ReactNode, useId } from 'react'

import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { recordIaAction } from '@/store/ia-metrics'
import { themeModePick } from '@/store/ia-metrics-contract'
import { useTheme } from '@/themes/context'

import { appearanceThemeCopy } from './appearance-theme-copy'
import { ListRow } from './primitives'

const MODES = ['system', 'light', 'dark'] as const

type ColorMode = (typeof MODES)[number]

interface ThumbnailOption<T extends string> {
  id: T
  label: string
  art: ReactNode
}

interface ThumbnailPickerProps<T extends string> {
  legend: string
  options: readonly ThumbnailOption<T>[]
  value: T
  onChange: (id: T) => void
  onPreview?: (id: T | null) => void
}

export function ThumbnailPicker<T extends string>({
  legend,
  options,
  value,
  onChange,
  onPreview
}: ThumbnailPickerProps<T>) {
  const group = useId()

  return (
    <fieldset
      className="appearance-thumbs"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onPreview?.(null)
        }
      }}
      onPointerLeave={() => onPreview?.(null)}
    >
      <legend className="sr-only">{legend}</legend>
      {options.map(option => (
        <label
          className="appearance-thumb"
          data-selected={option.id === value || undefined}
          key={option.id}
          onPointerEnter={() => onPreview?.(option.id)}
        >
          <input
            checked={option.id === value}
            className="sr-only"
            name={group}
            onChange={() => {
              triggerHaptic('selection')
              onChange(option.id)
            }}
            onFocus={() => onPreview?.(option.id)}
            type="radio"
            value={option.id}
          />
          <span aria-hidden className="appearance-thumb-art">
            {option.art}
          </span>
          <span className="appearance-thumb-label">{option.label}</span>
        </label>
      ))}
    </fieldset>
  )
}

function ModePreview({ mode }: { mode: 'light' | 'dark' }) {
  return (
    <span className="appearance-thumb-mode" data-mode={mode}>
      <span className="appearance-thumb-mode-rail">
        <span className="appearance-thumb-dot" />
        <span className="appearance-thumb-bar" />
        <span className="appearance-thumb-bar" />
      </span>
      <span className="appearance-thumb-mode-stage">
        <span className="appearance-thumb-bar" />
        <span className="appearance-thumb-mode-message" />
      </span>
    </span>
  )
}

function ColorModeArt({ mode }: { mode: ColorMode }) {
  if (mode !== 'system') {
    return <ModePreview mode={mode} />
  }

  return (
    <span className="appearance-thumb-split">
      <ModePreview mode="light" />
      <ModePreview mode="dark" />
    </span>
  )
}

export function ColorModeRow() {
  const { locale, t } = useI18n()
  const [title, description] = appearanceThemeCopy(locale).colorMode
  const { mode, setMode } = useTheme()

  return (
    <ListRow
      action={
        <ThumbnailPicker
          legend={title}
          onChange={option => {
            setMode(option)
            const pick = themeModePick(option)

            if (pick) {
              recordIaAction(pick)
            }
          }}
          options={MODES.map(id => ({ id, label: t.settings.modeOptions[id].label, art: <ColorModeArt mode={id} /> }))}
          value={mode}
        />
      }
      className="appearance-thumb-row-setting"
      description={description}
      title={title}
    />
  )
}
