import '@winkfold/avatars/styles.css'

import { Avatar } from '@winkfold/avatars'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { cn } from '@/lib/utils'
import {
  formatWinkfoldSpec,
  getPackCatalog,
  randomWinkfoldSpec,
  resolveWinkfoldSpec,
  toWinkfoldAvatarShape,
  WINKFOLD_PACKS,
  WINKFOLD_PALETTES,
  WINKFOLD_SHAPES,
  type WinkfoldPack,
  type WinkfoldPaletteName,
  type WinkfoldUiShape
} from '@/lib/winkfold-spec'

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

  const explicitHex =
    typeof color === 'string' && /^#[\da-f]{3}([\da-f]{3})?$/i.test(color.trim()) ? color.trim() : null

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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div aria-label="Avatar shape" className="inline-flex items-center gap-1" role="group">
          {WINKFOLD_SHAPES.map(entry => {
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
          })}
        </div>

        {!disableColors ? (
          <div aria-label="Color palette" className="flex flex-wrap items-center gap-1" role="group">
            {WINKFOLD_PALETTES.map(entry => {
              const active = explicitHex
                ? explicitHex.toLowerCase() === entry.accent.toLowerCase()
                : entry.id === resolved.palette

              return (
                <button
                  aria-label={entry.label}
                  aria-pressed={active}
                  className={cn(
                    'size-4 rounded-full border transition-transform hover:scale-110',
                    active ? 'scale-110 border-white ring-2 ring-(--ui-accent)' : 'border-black/20'
                  )}
                  key={entry.id}
                  onClick={() => {
                    emitSpec({ palette: null })
                    onColor?.(entry.accent)
                  }}
                  style={{ backgroundColor: entry.accent }}
                  title={entry.label}
                  type="button"
                />
              )
            })}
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
                onClick={() => emitSpec({ pack: item.pack, slug: item.slug })}
                title={item.name}
                type="button"
              >
                <span
                  className="inline-flex size-9 items-center justify-center overflow-hidden"
                  style={{
                    borderRadius:
                      resolved.shape === 'circle' ? '50%' : resolved.shape === 'square' ? '4px' : '26%'
                  }}
                >
                  <Avatar
                    avatar={item.id}
                    background={explicitHex ?? undefined}
                    colors={explicitHex ? [explicitHex] : (resolved.palette ?? [resolved.accentColor])}
                    interactive={false}
                    motion="hover"
                    name={profile || item.slug}
                    shape={toWinkfoldAvatarShape(resolved.shape)}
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
