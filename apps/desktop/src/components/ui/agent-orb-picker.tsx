import { catalogIndexOf, parseWinkfoldSpec, resolveWinkfoldSpec } from '@/lib/winkfold-spec'

import { WinkfoldAvatarPicker } from './winkfold-avatar-picker'

export interface AgentOrbPickerProps {
  index: number
  inverted: boolean
  color: null | string
  profile?: null | string
  shape?: null | string
  disableColors?: boolean
  showGrid?: boolean
  colorLabel?: string
  artworkLabel?: string
  onIndex: (index: number) => void
  onInverted: (inverted: boolean) => void
  onColor: (hue: string) => void
  onShape?: (spec: string) => void
}

export function AgentOrbPicker({
  color,
  disableColors = false,
  index,
  inverted,
  onColor,
  onIndex,
  onInverted,
  onShape,
  profile,
  shape,
  showGrid = true
}: AgentOrbPickerProps) {
  const effectiveShape =
    shape ??
    resolveWinkfoldSpec(profile, null, {
      color,
      index,
      inverted
    })

  const currentSpec =
    typeof effectiveShape === 'string'
      ? effectiveShape
      : `winkfold:${effectiveShape.pack}:${effectiveShape.slug}:${effectiveShape.shape}${effectiveShape.palette ? `:${effectiveShape.palette}` : ''}`

  const handleShape = (nextSpec: string) => {
    onShape?.(nextSpec)
    const parsed = parseWinkfoldSpec(nextSpec)

    if (parsed) {
      onIndex(catalogIndexOf(parsed.avatarId))
      const nextInverted = parsed.shape === 'circle'

      if (nextInverted !== inverted) {
        onInverted(nextInverted)
      }
    }
  }

  return (
    <div className="w-full" data-slot="agent-orb-picker">
      <WinkfoldAvatarPicker
        color={color}
        disableColors={disableColors}
        onColor={onColor}
        onShape={handleShape}
        profile={profile}
        shape={currentSpec}
        showGrid={showGrid}
      />
    </div>
  )
}
