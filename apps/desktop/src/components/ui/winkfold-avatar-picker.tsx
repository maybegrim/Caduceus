import '@winkfold/avatars/styles.css'

import { Avatar } from '@winkfold/avatars'
import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { cn } from '@/lib/utils'
import {
  formatWinkfoldSpec,
  getPackCatalog,
  isNativeColorWinkfoldPack,
  isTransparentSilhouetteWinkfoldPack,
  randomWinkfoldSpec,
  resolveWinkfoldSpec,
  toWinkfoldAvatarShape,
  WINKFOLD_AVATAR_SWATCHES,
  WINKFOLD_PACKS,
  WINKFOLD_SHAPES,
  type WinkfoldPack,
  type WinkfoldPaletteName,
  type WinkfoldUiShape
} from '@/lib/winkfold-spec'

const HEX6_RE = /^#[\da-f]{6}$/i
const HEX3_RE = /^#([\da-f])([\da-f])([\da-f])$/i

function normalizeHex6(value: null | string | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()

  if (HEX6_RE.test(trimmed)) {
    return trimmed.toUpperCase()
  }

  const short = HEX3_RE.exec(trimmed)

  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase()
  }

  return null
}

export interface WinkfoldAvatarPickerProps {
  profile?: null | string
  shape?: null | string
  color?: null | string
  disableColors?: boolean
  showGrid?: boolean
  onShape: (spec: string) => void
  onColor?: (color: string) => void
}

export function WinkfoldAvatarPicker({
  color,
  disableColors = false,
  onColor,
  onShape,
  profile,
  shape,
  showGrid = true
}: WinkfoldAvatarPickerProps) {
  const resolved = resolveWinkfoldSpec(profile, shape, { color })
  const [activePack, setActivePack] = useState<WinkfoldPack>(resolved.pack)
  const [query, setQuery] = useState('')
  const [userPickedColor, setUserPickedColor] = useState(false)

  const items = useMemo(() => {
    const packItems = getPackCatalog(activePack)
    const trimmed = query.trim().toLowerCase()

    if (!trimmed) {
      return packItems
    }

    return packItems.filter(
      item => item.name.toLowerCase().includes(trimmed) || item.slug.toLowerCase().includes(trimmed)
    )
  }, [activePack, query])

  const emitSpec = (next: {
    pack?: WinkfoldPack
    slug?: string
    shape?: WinkfoldUiShape
    palette?: WinkfoldPaletteName | null
  }) => {
    const spec = formatWinkfoldSpec({
      pack: next.pack ?? resolved.pack,
      palette: next.palette !== undefined ? next.palette : resolved.palette,
      shape: next.shape ?? resolved.shape,
      slug: next.slug ?? resolved.slug
    })
    onShape(spec)
  }

  const handleRandomize = () => {
    const pick = randomWinkfoldSpec(activePack, resolved.avatarId)
    emitSpec({ pack: pick.pack, slug: pick.slug })
  }

  const explicitHex = normalizeHex6(color)
  const pickerHex = explicitHex ?? normalizeHex6(resolved.accentColor) ?? '#8B5CF6'
  const [hexDraft, setHexDraft] = useState(pickerHex)

  useEffect(() => {
    setHexDraft(pickerHex)
  }, [pickerHex])

  const commitColor = (hex: string) => {
    const normalized = hex.toUpperCase()
    setUserPickedColor(true)
    setHexDraft(normalized)
    emitSpec({ palette: null })
    onColor?.(normalized)
  }

  const commitDefaultColor = () => {
    setUserPickedColor(false)
    emitSpec({ palette: null })
    onColor?.('')
  }

  const isDefaultColorActive = !explicitHex && !resolved.palette
  const isCustomActive =
    Boolean(explicitHex) && !WINKFOLD_AVATAR_SWATCHES.some(entry => entry.hex.toLowerCase() === explicitHex!.toLowerCase())

  return (
    <div className="flex w-full flex-col gap-2.5" data-slot="winkfold-avatar-picker">
      <div className="flex flex-wrap items-center gap-1" role="tablist">
        {WINKFOLD_PACKS.map(pack => {
          const selected = pack.id === activePack

          return (
            <button
              aria-selected={selected}
              className={cn(
                'rounded-md px-2 py-1 text-xs font-medium transition-colors',
                selected
                  ? 'bg-(--ui-accent) text-white'
                  : 'bg-(--chrome-action-hover) text-(--ui-text-secondary) hover:text-(--ui-text-primary)'
              )}
              key={pack.id}
              onClick={() => setActivePack(pack.id)}
              role="tab"
              type="button"
            >
              {pack.label}
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <input
            aria-label="Search avatars"
            className="h-7 w-full rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) px-2.5 text-xs text-(--ui-text-primary) placeholder:text-(--ui-text-tertiary) focus:border-(--ui-accent) focus:outline-none"
            onChange={event => setQuery(event.target.value)}
            placeholder="Filter characters..."
            type="search"
            value={query}
          />
        </div>
        <Button
          aria-label="Randomize avatar"
          className="h-7 gap-1 px-2 text-xs"
          onClick={handleRandomize}
          size="sm"
          type="button"
          variant="secondary"
        >
          <Codicon aria-hidden name="sparkle" />
          <span>Randomize</span>
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <div aria-label="Avatar shape" className="inline-flex items-center gap-1" role="group">
          {activePack === 'bauhaus' ? (
            <span className="rounded-md border border-(--ui-stroke-secondary) bg-(--chrome-action-hover) px-2 py-0.5 text-xs text-(--ui-text-secondary)">
              Freeform silhouette
            </span>
          ) : (
            WINKFOLD_SHAPES.map(entry => {
              const active = entry.id === resolved.shape

              return (
                <button
                  aria-pressed={active}
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-xs transition-colors',
                    active
                      ? 'border-(--ui-accent) bg-(--chrome-action-hover) text-(--ui-text-primary)'
                      : 'border-(--ui-stroke-secondary) text-(--ui-text-tertiary) hover:text-(--ui-text-primary)'
                  )}
                  key={entry.id}
                  onClick={() => emitSpec({ shape: entry.id })}
                  type="button"
                >
                  {entry.label}
                </button>
              )
            })
          )}
        </div>

        {!disableColors ? (
          <div aria-label="Color palette" className="flex flex-col gap-1.5" role="group">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                aria-label="Default colors"
                aria-pressed={isDefaultColorActive}
                className={cn(
                  'size-5 rounded-full border transition-transform hover:scale-110',
                  isDefaultColorActive ? 'scale-110 border-white ring-2 ring-(--ui-accent)' : 'border-black/20'
                )}
                onClick={commitDefaultColor}
                style={{
                  background:
                    'conic-gradient(#FFD531 0deg 90deg, #C5DA62 90deg 180deg, #A1CAD7 180deg 270deg, #F599B6 270deg 360deg)'
                }}
                title="Default pack colors"
                type="button"
              />
              {WINKFOLD_AVATAR_SWATCHES.map(entry => {
                const active = explicitHex
                  ? explicitHex.toLowerCase() === entry.hex.toLowerCase()
                  : !isNativeColorWinkfoldPack(resolved.pack) && pickerHex.toLowerCase() === entry.hex.toLowerCase()

                return (
                  <button
                    aria-label={entry.label}
                    aria-pressed={active}
                    className={cn(
                      'size-5 rounded-full border transition-transform hover:scale-110',
                      active ? 'scale-110 border-white ring-2 ring-(--ui-accent)' : 'border-black/20'
                    )}
                    key={entry.id}
                    onClick={() => commitColor(entry.hex)}
                    style={{ backgroundColor: entry.hex }}
                    title={entry.label}
                    type="button"
                  />
                )
              })}

              <label
                className={cn(
                  'relative inline-flex size-5 cursor-pointer items-center justify-center overflow-hidden rounded-full border transition-transform hover:scale-110',
                  isCustomActive ? 'scale-110 border-white ring-2 ring-(--ui-accent)' : 'border-black/20'
                )}
                style={{
                  background:
                    'conic-gradient(#EF4444, #F59E0B, #EAB308, #22C55E, #06B6D4, #3B82F6, #8B5CF6, #EC4899, #EF4444)'
                }}
                title="Custom color"
              >
                <input
                  aria-label="Custom avatar color"
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  onChange={event => {
                    const next = normalizeHex6(event.target.value)

                    if (next) {
                      commitColor(next)
                    }
                  }}
                  type="color"
                  value={pickerHex.toLowerCase()}
                />
              </label>

              <input
                aria-label="Custom avatar hex color"
                className="h-6 w-[4.75rem] rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) px-1.5 font-mono text-[11px] text-(--ui-text-primary) uppercase focus:border-(--ui-accent) focus:outline-none"
                maxLength={7}
                onChange={event => {
                  const raw = event.target.value
                  const formatted = raw && !raw.startsWith('#') ? `#${raw}` : raw
                  setHexDraft(formatted)

                  if (HEX6_RE.test(formatted.trim())) {
                    commitColor(formatted.trim())
                  }
                }}
                placeholder="#8B5CF6"
                spellCheck={false}
                type="text"
                value={hexDraft}
              />
            </div>
          </div>
        ) : null}
      </div>

      {showGrid ? (
        <div
          aria-label="Winkfold characters"
          className="grid max-h-48 grid-cols-5 gap-1.5 overflow-y-auto rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) p-2"
          role="group"
        >
          {items.map(item => {
            const selected = item.id === resolved.avatarId
            const isBauhaus = item.pack === 'bauhaus'
            const isNativeColor = isNativeColorWinkfoldPack(item.pack)
            const isTransparent = resolved.shape === 'auto' || isTransparentSilhouetteWinkfoldPack(item.pack)
            const showNativeColors =
              isNativeColor &&
              !userPickedColor &&
              (!isNativeColorWinkfoldPack(resolved.pack) || (!explicitHex && !resolved.palette))
            const cellColors = isNativeColor
              ? showNativeColors
                ? undefined
                : explicitHex
                  ? [explicitHex]
                  : resolved.palette
                    ? resolved.palette
                    : undefined
              : explicitHex
                ? [explicitHex]
                : (resolved.palette ?? [resolved.accentColor])

            return (
              <button
                aria-label={item.name}
                aria-pressed={selected}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 rounded-md border p-1 transition-colors hover:bg-(--chrome-action-hover)',
                  selected
                    ? 'border-(--ui-accent) bg-(--chrome-action-hover)'
                    : 'border-transparent'
                )}
                key={item.id}
                onClick={() => {
                  if (showNativeColors) {
                    emitSpec({ pack: item.pack, palette: null, slug: item.slug })
                    onColor?.('')
                  } else {
                    emitSpec({ pack: item.pack, slug: item.slug })
                  }
                }}
                title={item.name}
                type="button"
              >
                <span
                  className={cn(
                    'inline-flex size-9 items-center justify-center',
                    isTransparent ? 'overflow-visible' : 'overflow-hidden'
                  )}
                  style={
                    isTransparent
                      ? undefined
                      : {
                          borderRadius:
                            resolved.shape === 'circle' ? '50%' : resolved.shape === 'square' ? '4px' : '26%'
                        }
                  }
                >
                  <Avatar
                    avatar={item.id}
                    colors={cellColors}
                    embedStyles={false}
                    interactive={false}
                    motion="hover"
                    name={profile || item.slug}
                    shape={isBauhaus ? 'auto' : toWinkfoldAvatarShape(resolved.shape)}
                    size={36}
                    variant={item.pack}
                  />
                </span>
              </button>
            )
          })}
          {items.length === 0 ? (
            <div className="col-span-5 py-4 text-center text-xs text-(--ui-text-tertiary)">No matching characters</div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
