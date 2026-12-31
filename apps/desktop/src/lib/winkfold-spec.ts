import {
  ALL_AVATARS,
  hashSeed,
  PALETTES,
  type AvatarPack,
  type AvatarShape,
  type PaletteName
} from '@winkfold/avatars'
import rawCatalog from '@winkfold/avatars/catalog'

import { $portalAgentAvatars, portalAgentAvatarKey } from '@/store/portal-agent-avatar'
import { $profileColors, normalizeProfileKey } from '@/store/profile'

export type WinkfoldPack = Exclude<AvatarPack, 'fruits'>
export type WinkfoldUiShape = 'squircle' | 'circle' | 'square' | 'auto'
export type WinkfoldPaletteName = PaletteName
export type WinkfoldPalette = WinkfoldPaletteName

export interface WinkfoldCatalogItem {
  readonly id: string
  readonly pack: WinkfoldPack
  readonly name: string
  readonly slug: string
  readonly src: string
  readonly still: string
  readonly defaultBg: string
}

export interface WinkfoldPackInfo {
  readonly id: WinkfoldPack
  readonly label: string
}

export interface WinkfoldPaletteInfo {
  readonly id: WinkfoldPaletteName
  readonly label: string
  readonly accent: string
  readonly colors: readonly string[]
}

export interface WinkfoldColorSwatch {
  readonly id: string
  readonly label: string
  readonly hex: string
}

export interface ParsedWinkfoldSpec {
  readonly pack: WinkfoldPack
  readonly avatarId: string
  readonly slug: string
  readonly shape: WinkfoldUiShape
  readonly palette?: WinkfoldPaletteName
}

export interface ResolvedWinkfoldSpec extends ParsedWinkfoldSpec {
  readonly item: WinkfoldCatalogItem
  readonly accentColor: string
  readonly explicit: boolean
}

export const WINKFOLD_PACKS: readonly WinkfoldPackInfo[] = [
  { id: 'doodles', label: 'Doodles' },
  { id: 'blocks', label: 'Blocks' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'bloom', label: 'Bloom' },
  { id: 'stamps', label: 'Stamps' },
  { id: 'pixels', label: 'Pixels' },
  { id: 'blots', label: 'Blots' },
  { id: 'bauhaus', label: 'Bauhaus' },
  { id: 'orcs', label: 'Orcs' },
  { id: 'planets', label: 'Planets' },
  { id: 'petals', label: 'Petals' }
]

export const WINKFOLD_SHAPES: readonly { readonly id: WinkfoldUiShape; readonly label: string }[] = [
  { id: 'squircle', label: 'Squircle' },
  { id: 'circle', label: 'Circle' },
  { id: 'square', label: 'Square' },
  { id: 'auto', label: 'Freeform' }
]

export const WINKFOLD_PALETTES: readonly WinkfoldPaletteInfo[] = [
  { id: 'vivid', label: 'Vivid', accent: '#108DFB', colors: PALETTES.vivid },
  { id: 'sunny', label: 'Sunny', accent: '#EE774D', colors: PALETTES.sunny },
  { id: 'candy', label: 'Candy', accent: '#FF5D8F', colors: PALETTES.candy },
  { id: 'ocean', label: 'Ocean', accent: '#00B4D8', colors: PALETTES.ocean },
  { id: 'pastel', label: 'Pastel', accent: '#BDB2FF', colors: PALETTES.pastel },
  { id: 'editorial', label: 'Editorial', accent: '#D4A373', colors: PALETTES.editorial },
  { id: 'earth', label: 'Earth', accent: '#DDA15E', colors: PALETTES.earth },
  { id: 'mono', label: 'Mono', accent: '#71717A', colors: PALETTES.mono },
  { id: 'boring', label: 'Classic', accent: '#F0AB3D', colors: PALETTES.boring }
]

export const WINKFOLD_AVATAR_SWATCHES: readonly WinkfoldColorSwatch[] = [
  { hex: '#8B5CF6', id: 'electric-violet', label: 'Electric Violet' },
  { hex: '#A855F7', id: 'royal-purple', label: 'Royal Purple' },
  { hex: '#6366F1', id: 'indigo', label: 'Indigo' },
  { hex: '#7C3AED', id: 'iris', label: 'Iris' },
  { hex: '#2563EB', id: 'cobalt', label: 'Cobalt' },
  { hex: '#3B82F6', id: 'azure', label: 'Azure' },
  { hex: '#0EA5E9', id: 'sky', label: 'Sky' },
  { hex: '#06B6D4', id: 'cyan', label: 'Cyan' },
  { hex: '#22D3EE', id: 'aqua', label: 'Aqua' },
  { hex: '#14B8A6', id: 'teal', label: 'Teal' },
  { hex: '#10B981', id: 'emerald', label: 'Emerald' },
  { hex: '#22C55E', id: 'jade', label: 'Jade' },
  { hex: '#34D399', id: 'mint', label: 'Mint' },
  { hex: '#84CC16', id: 'lime', label: 'Lime' },
  { hex: '#EAB308', id: 'gold', label: 'Gold' },
  { hex: '#F59E0B', id: 'amber', label: 'Amber' },
  { hex: '#F97316', id: 'tangerine', label: 'Tangerine' },
  { hex: '#FB7185', id: 'coral', label: 'Coral' },
  { hex: '#EF4444', id: 'crimson', label: 'Crimson' },
  { hex: '#F43F5E', id: 'rose', label: 'Rose' },
  { hex: '#EC4899', id: 'magenta', label: 'Magenta' },
  { hex: '#D946EF', id: 'fuchsia', label: 'Fuchsia' },
  { hex: '#C2410C', id: 'terracotta', label: 'Terracotta' },
  { hex: '#64748B', id: 'slate', label: 'Slate' }
]

const VALID_PACKS = new Set<string>(WINKFOLD_PACKS.map(entry => entry.id))
const VALID_SHAPES = new Set<string>(WINKFOLD_SHAPES.map(entry => entry.id))
const VALID_PALETTES = new Set<string>(WINKFOLD_PALETTES.map(entry => entry.id))

export const WINKFOLD_CATALOG: readonly WinkfoldCatalogItem[] = (rawCatalog as readonly (Omit<
  WinkfoldCatalogItem,
  'pack'
> & { pack: string })[]).length
  ? (rawCatalog as readonly (Omit<WinkfoldCatalogItem, 'pack'> & { pack: string })[]).filter(
      (item): item is WinkfoldCatalogItem => VALID_PACKS.has(item.pack)
    )
  : ALL_AVATARS.filter(item => VALID_PACKS.has(item.pack)).map(item => ({
      defaultBg: item.defaultBg,
      id: item.id,
      name: item.name,
      pack: item.pack as WinkfoldPack,
      slug: item.slug,
      src: '',
      still: ''
    }))

const CATALOG_BY_ID = new Map<string, WinkfoldCatalogItem>()
const CATALOG_BY_PACK = new Map<WinkfoldPack, WinkfoldCatalogItem[]>()

for (const pack of WINKFOLD_PACKS) {
  CATALOG_BY_PACK.set(pack.id, [])
}

for (const item of WINKFOLD_CATALOG) {
  CATALOG_BY_ID.set(item.id, item)
  CATALOG_BY_PACK.get(item.pack)?.push(item)
}

const DEFAULT_FALLBACK_PACKS: readonly WinkfoldPack[] = [
  'doodles',
  'blocks',
  'bloom',
  'blots',
  'pixels',
  'bauhaus',
  'orcs',
  'planets',
  'petals'
]

export function isNativeColorWinkfoldPack(pack: WinkfoldPack): boolean {
  return pack === 'bauhaus' || pack === 'orcs' || pack === 'planets' || pack === 'petals'
}

export function isTransparentSilhouetteWinkfoldPack(pack: WinkfoldPack): boolean {
  return (
    pack === 'pixels' ||
    pack === 'stamps' ||
    pack === 'bloom' ||
    pack === 'bauhaus' ||
    pack === 'orcs' ||
    pack === 'planets' ||
    pack === 'petals'
  )
}

const DEFAULT_FALLBACK_ITEMS: readonly WinkfoldCatalogItem[] = WINKFOLD_CATALOG.filter(item =>
  DEFAULT_FALLBACK_PACKS.includes(item.pack)
)

const VIBRANT_ACCENTS: readonly string[] = [
  '#F97316',
  '#10B981',
  '#8B5CF6',
  '#3B82F6',
  '#EC4899',
  '#06B6D4',
  '#EAB308',
  '#EF4444',
  '#6366F1',
  '#14B8A6'
]

const ORB_SHAPE_RE = /^orb:(\d{1,3})(:inv)?$/

export function isWinkfoldPack(value: unknown): value is WinkfoldPack {
  return typeof value === 'string' && VALID_PACKS.has(value)
}

export function isWinkfoldShape(value: unknown): value is WinkfoldUiShape {
  return typeof value === 'string' && VALID_SHAPES.has(value)
}

export function isWinkfoldPalette(value: unknown): value is WinkfoldPaletteName {
  return typeof value === 'string' && VALID_PALETTES.has(value)
}

export function getPackCatalog(pack: WinkfoldPack): readonly WinkfoldCatalogItem[] {
  return CATALOG_BY_PACK.get(pack) ?? []
}

export function findCatalogItem(pack: WinkfoldPack, avatarIdOrSlug: string): WinkfoldCatalogItem | null {
  const trimmed = avatarIdOrSlug.trim()

  if (!trimmed) {
    return null
  }

  const direct = CATALOG_BY_ID.get(trimmed)

  if (direct && direct.pack === pack) {
    return direct
  }

  const slug = trimmed.includes('/') ? trimmed.slice(trimmed.indexOf('/') + 1) : trimmed

  return CATALOG_BY_ID.get(`${pack}/${slug}`) ?? null
}

export function catalogIndexOf(avatarId: string): number {
  const index = WINKFOLD_CATALOG.findIndex(item => item.id === avatarId)

  return index >= 0 ? index : 0
}

export function catalogItemAtIndex(index: number): WinkfoldCatalogItem {
  const count = WINKFOLD_CATALOG.length

  if (!count) {
    return {
      defaultBg: '#8B5CF6',
      id: 'doodles/winking',
      name: 'Winking',
      pack: 'doodles',
      slug: 'winking',
      src: '',
      still: ''
    }
  }

  const safe = Number.isFinite(index) ? ((Math.trunc(index) % count) + count) % count : 0

  return WINKFOLD_CATALOG[safe]!
}

export function toWinkfoldAvatarShape(shape: WinkfoldUiShape): AvatarShape {
  if (shape === 'auto') {
    return 'auto'
  }

  if (shape === 'circle') {
    return 'circle'
  }

  if (shape === 'square') {
    return 'square'
  }

  return 'squircle'
}

export function isWinkfoldSpec(shape: null | string | undefined): boolean {
  return typeof shape === 'string' && shape.trim().startsWith('winkfold:')
}

export function parseWinkfoldSpec(shape: null | string | undefined): ParsedWinkfoldSpec | null {
  if (typeof shape !== 'string') {
    return null
  }

  const trimmed = shape.trim()

  if (!trimmed.startsWith('winkfold:')) {
    return null
  }

  const parts = trimmed.split(':')
  const rawPack = parts[1]?.trim() ?? ''
  const rawAvatar = parts[2]?.trim() ?? ''

  if (!isWinkfoldPack(rawPack) || !rawAvatar) {
    return null
  }

  const item = findCatalogItem(rawPack, rawAvatar)

  if (!item) {
    return null
  }

  const rawShape = parts[3]?.trim() ?? ''
  const uiShape: WinkfoldUiShape =
    rawShape === 'rounded' ? 'square' : isWinkfoldShape(rawShape) ? rawShape : 'squircle'
  const rawPalette = parts[4]?.trim() ?? ''
  const palette = isWinkfoldPalette(rawPalette) ? rawPalette : undefined

  return {
    avatarId: item.id,
    pack: item.pack,
    palette,
    shape: uiShape,
    slug: item.slug
  }
}

export function formatWinkfoldSpec(spec: {
  pack: WinkfoldPack
  avatarId?: string
  slug?: string
  shape?: WinkfoldUiShape | 'rounded'
  palette?: WinkfoldPaletteName | null
}): string {
  const rawSlug = spec.slug || spec.avatarId || ''
  const slug = rawSlug.includes('/') ? rawSlug.slice(rawSlug.indexOf('/') + 1) : rawSlug
  const normalizedShape = spec.shape === 'rounded' ? 'square' : spec.shape
  const shape: WinkfoldUiShape = normalizedShape && isWinkfoldShape(normalizedShape) ? normalizedShape : 'squircle'

  if (spec.palette && isWinkfoldPalette(spec.palette)) {
    return `winkfold:${spec.pack}:${slug}:${shape}:${spec.palette}`
  }

  return `winkfold:${spec.pack}:${slug}:${shape}`
}

export function defaultWinkfoldItemFor(seed: null | string | undefined): WinkfoldCatalogItem {
  const key = normalizeProfileKey(seed).toLowerCase()
  const pool = DEFAULT_FALLBACK_ITEMS.length ? DEFAULT_FALLBACK_ITEMS : WINKFOLD_CATALOG

  if (key === 'default' || key === 'hermes') {
    return CATALOG_BY_ID.get('doodles/starry-grin') ?? pool[0]!
  }

  const h = hashSeed(key)

  return pool[h % pool.length]!
}

function deterministicAccentFor(seed: null | string | undefined, item?: WinkfoldCatalogItem): string {
  const key = normalizeProfileKey(seed).toLowerCase()

  if (key === 'default' || key === 'hermes') {
    return '#8B5CF6'
  }

  const h = hashSeed(key)

  return VIBRANT_ACCENTS[h % VIBRANT_ACCENTS.length] ?? item?.defaultBg ?? '#8B5CF6'
}

export function paletteAccentColor(palette: WinkfoldPaletteName | undefined, seed: string): string | null {
  if (!palette) {
    return null
  }

  const colors = PALETTES[palette]

  if (!colors?.length) {
    return null
  }

  const h = hashSeed(seed || 'agent')

  return colors[h % colors.length] ?? colors[0] ?? null
}

export function resolveWinkfoldSpec(
  seed: null | string | undefined,
  shape?: null | string,
  options?: {
    color?: null | string
    index?: number
    inverted?: boolean
    defaultPack?: 'all' | WinkfoldPack
    defaultShape?: WinkfoldUiShape
    defaultPalette?: 'auto' | WinkfoldPaletteName
    seedSalt?: number
  }
): ResolvedWinkfoldSpec {
  const key = normalizeProfileKey(seed).toLowerCase()
  const parsed = parseWinkfoldSpec(shape)

  if (parsed) {
    const item = findCatalogItem(parsed.pack, parsed.slug) ?? defaultWinkfoldItemFor(key)
    const accentColor =
      options?.color?.trim() ||
      paletteAccentColor(parsed.palette, key) ||
      (isNativeColorWinkfoldPack(item.pack) ? item.defaultBg : deterministicAccentFor(key, item))

    return {
      ...parsed,
      accentColor,
      explicit: true,
      item
    }
  }

  if (typeof options?.index === 'number' && Number.isFinite(options.index)) {
    const item = catalogItemAtIndex(options.index)
    const uiShape: WinkfoldUiShape = options.inverted ? 'circle' : (options.defaultShape ?? 'squircle')
    const palette =
      options.defaultPalette && options.defaultPalette !== 'auto' && isWinkfoldPalette(options.defaultPalette)
        ? options.defaultPalette
        : undefined

    return {
      accentColor:
        options.color?.trim() ||
        paletteAccentColor(palette, key) ||
        (isNativeColorWinkfoldPack(item.pack) ? item.defaultBg : deterministicAccentFor(key, item)),
      avatarId: item.id,
      explicit: false,
      item,
      pack: item.pack,
      palette,
      shape: uiShape,
      slug: item.slug
    }
  }

  if (typeof shape === 'string') {
    const orbMatch = ORB_SHAPE_RE.exec(shape.trim())

    if (orbMatch) {
      const idx = Number.parseInt(orbMatch[1]!, 10)
      const item = catalogItemAtIndex(idx)
      const uiShape: WinkfoldUiShape = orbMatch[2] ? 'circle' : (options?.defaultShape ?? 'squircle')

      return {
        accentColor:
          options?.color?.trim() ||
          (isNativeColorWinkfoldPack(item.pack) ? item.defaultBg : deterministicAccentFor(key, item)),
        avatarId: item.id,
        explicit: false,
        item,
        pack: item.pack,
        shape: uiShape,
        slug: item.slug
      }
    }
  }

  const salt = typeof options?.seedSalt === 'number' && Number.isFinite(options.seedSalt) && options.seedSalt > 0 ? Math.trunc(options.seedSalt) : 0
  const saltedSeed = salt > 0 ? `${key}#${salt}` : key
  const customPack =
    options?.defaultPack && options.defaultPack !== 'all' && isWinkfoldPack(options.defaultPack)
      ? options.defaultPack
      : null

  let item: WinkfoldCatalogItem

  if (customPack) {
    const packPool = getPackCatalog(customPack)
    const pool = packPool.length ? packPool : WINKFOLD_CATALOG
    item = pool[hashSeed(saltedSeed) % pool.length]!
  } else if (salt > 0) {
    const pool = DEFAULT_FALLBACK_ITEMS.length ? DEFAULT_FALLBACK_ITEMS : WINKFOLD_CATALOG
    item = pool[hashSeed(saltedSeed) % pool.length]!
  } else {
    item = defaultWinkfoldItemFor(key)
  }

  const uiShape: WinkfoldUiShape =
    options?.defaultShape && isWinkfoldShape(options.defaultShape)
      ? options.defaultShape
      : shape === 'circle'
        ? 'circle'
        : 'squircle'

  const explicitColor = options?.color?.trim() || ''
  const palette =
    !explicitColor &&
    options?.defaultPalette &&
    options.defaultPalette !== 'auto' &&
    isWinkfoldPalette(options.defaultPalette)
      ? options.defaultPalette
      : undefined

  return {
    accentColor:
      explicitColor ||
      paletteAccentColor(palette, saltedSeed) ||
      (isNativeColorWinkfoldPack(item.pack) ? item.defaultBg : deterministicAccentFor(saltedSeed, item)),
    avatarId: item.id,
    explicit: false,
    item,
    pack: item.pack,
    palette,
    shape: uiShape,
    slug: item.slug
  }
}

export function resolveBotAccentColor(
  profile: null | string | undefined,
  connectionId?: null | string,
  customColor?: null | string
): string {
  const explicitColor = typeof customColor === 'string' ? customColor.trim() : ''

  if (explicitColor) {
    return explicitColor
  }

  const key = normalizeProfileKey(profile)
  const scopedKey = portalAgentAvatarKey(key, connectionId)
  const stored = $portalAgentAvatars.get()[scopedKey]

  if (stored?.color?.trim()) {
    return stored.color.trim()
  }

  const isLocal = !connectionId || connectionId.trim() === '' || connectionId.trim() === 'local'

  if (isLocal) {
    const profileSaved = $profileColors.get()[key]

    if (profileSaved?.trim()) {
      return profileSaved.trim()
    }
  }

  const spec = resolveWinkfoldSpec(key, stored?.shape, {
    index: stored?.index,
    inverted: stored?.inverted
  })

  return spec.accentColor
}

export function randomWinkfoldSpec(pack?: WinkfoldPack, currentAvatarId?: string): ParsedWinkfoldSpec {
  const pool = pack ? getPackCatalog(pack) : WINKFOLD_CATALOG
  const items = pool.length ? pool : WINKFOLD_CATALOG
  let nextIndex = Math.floor(Math.random() * items.length)

  if (items.length > 1 && items[nextIndex]?.id === currentAvatarId) {
    nextIndex = (nextIndex + 1) % items.length
  }

  const item = items[nextIndex]!

  return {
    avatarId: item.id,
    pack: item.pack,
    shape: 'squircle',
    slug: item.slug
  }
}
