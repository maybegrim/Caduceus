import type { ExpressionId, ShapeId } from '@meowsora/bloub'
import type { PlushCharacterId } from '@meowsora/bloub/plush'

export type BloubFamilyPack = 'bloub' | 'plush'

export interface BloubShapeInfo {
  readonly id: ShapeId
  readonly label: string
  readonly defaultColor: string
}

export interface PlushPresetInfo {
  readonly id: PlushCharacterId
  readonly label: string
  readonly shape: ShapeId
  readonly color: string
}

export interface BloubExpressionInfo {
  readonly id: ExpressionId
  readonly label: string
}

export interface BloubCatalogItem {
  readonly id: string
  readonly pack: BloubFamilyPack
  readonly name: string
  readonly slug: string
  readonly src: string
  readonly still: string
  readonly defaultBg: string
}

export interface ParsedBloubSlug {
  readonly baseSlug: string
  readonly expression: ExpressionId | null
}

export const BLOU_SHAPES: readonly BloubShapeInfo[] = [
  { defaultColor: '#8B5CF6', id: 'ghost', label: 'Ghost' },
  { defaultColor: '#EC4899', id: 'octopus', label: 'Octopus' },
  { defaultColor: '#06B6D4', id: 'jellyfish', label: 'Jellyfish' },
  { defaultColor: '#3B82F6', id: 'cloud', label: 'Cloud' },
  { defaultColor: '#0EA5E9', id: 'droplet', label: 'Droplet' },
  { defaultColor: '#10B981', id: 'pebble', label: 'Pebble' },
  { defaultColor: '#6366F1', id: 'circle', label: 'Circle' },
  { defaultColor: '#A855F7', id: 'squircle', label: 'Squircle' },
  { defaultColor: '#14B8A6', id: 'capsule', label: 'Capsule' },
  { defaultColor: '#F59E0B', id: 'triangle', label: 'Triangle' },
  { defaultColor: '#EF4444', id: 'diamond', label: 'Diamond' },
  { defaultColor: '#F97316', id: 'pentagon', label: 'Pentagon' },
  { defaultColor: '#22C55E', id: 'hexagon', label: 'Hexagon' },
  { defaultColor: '#64748B', id: 'square', label: 'Square' }
]

export const PLUSH_CHARACTER_PRESETS: readonly PlushPresetInfo[] = [
  { color: '#E45206', id: 'nexo', label: 'Nexo', shape: 'squircle' },
  { color: '#22C377', id: 'vita', label: 'Vita', shape: 'hexagon' },
  { color: '#DF2986', id: 'cloe', label: 'Cloe', shape: 'triangle' },
  { color: '#9A55EF', id: 'malu', label: 'Malu', shape: 'circle' },
  { color: '#E94741', id: 'yoshi', label: 'Yoshi', shape: 'capsule' },
  { color: '#EFB428', id: 'fred', label: 'Fred', shape: 'hexagon' }
]

export const BLOU_EXPRESSIONS: readonly BloubExpressionInfo[] = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'attentive', label: 'Attentive' },
  { id: 'curious', label: 'Curious' },
  { id: 'happy', label: 'Happy' },
  { id: 'excited', label: 'Excited' },
  { id: 'laughing', label: 'Laughing' },
  { id: 'surprised', label: 'Surprised' },
  { id: 'proud', label: 'Proud' },
  { id: 'shy', label: 'Shy' },
  { id: 'sleepy', label: 'Sleepy' },
  { id: 'confused', label: 'Confused' },
  { id: 'wary', label: 'Wary' },
  { id: 'angry', label: 'Angry' },
  { id: 'sad', label: 'Sad' },
  { id: 'scared', label: 'Scared' },
  { id: 'unimpressed', label: 'Unimpressed' }
]

const VALID_EXPRESSIONS = new Set<string>(BLOU_EXPRESSIONS.map(entry => entry.id))
const VALID_SHAPES = new Set<string>(BLOU_SHAPES.map(entry => entry.id))
const PLUSH_PRESET_BY_ID = new Map<string, PlushPresetInfo>(PLUSH_CHARACTER_PRESETS.map(entry => [entry.id, entry]))
const BLOU_SHAPE_BY_ID = new Map<string, BloubShapeInfo>(BLOU_SHAPES.map(entry => [entry.id, entry]))

export function isBloubFamilyPack(pack: unknown): pack is BloubFamilyPack {
  return pack === 'bloub' || pack === 'plush'
}

export function isBloubExpression(value: unknown): value is ExpressionId {
  return typeof value === 'string' && VALID_EXPRESSIONS.has(value)
}

export function isBloubShape(value: unknown): value is ShapeId {
  return typeof value === 'string' && VALID_SHAPES.has(value)
}

export function findPlushPreset(baseSlug: string): PlushPresetInfo | null {
  return PLUSH_PRESET_BY_ID.get(baseSlug) ?? null
}

export function findBloubShapeInfo(shapeId: string): BloubShapeInfo | null {
  return BLOU_SHAPE_BY_ID.get(shapeId) ?? null
}

export function parseBloubSlug(rawSlug: string): ParsedBloubSlug {
  const trimmed = rawSlug.trim()
  const idx = trimmed.indexOf('--')

  if (idx < 0) {
    return { baseSlug: trimmed, expression: null }
  }

  const baseSlug = trimmed.slice(0, idx)
  const rawExpr = trimmed.slice(idx + 2)

  if (isBloubExpression(rawExpr)) {
    return { baseSlug, expression: rawExpr }
  }

  return { baseSlug: trimmed, expression: null }
}

export function formatBloubSlug(baseSlug: string, expression?: ExpressionId | null): string {
  const cleanBase = parseBloubSlug(baseSlug).baseSlug

  if (expression && expression !== 'neutral' && isBloubExpression(expression)) {
    return `${cleanBase}--${expression}`
  }

  return cleanBase
}

export function resolveBloubCatalogItems(): readonly BloubCatalogItem[] {
  const flatItems: BloubCatalogItem[] = BLOU_SHAPES.map(shape => ({
    defaultBg: shape.defaultColor,
    id: `bloub/${shape.id}`,
    name: shape.label,
    pack: 'bloub',
    slug: shape.id,
    src: '',
    still: ''
  }))

  const presetItems: BloubCatalogItem[] = PLUSH_CHARACTER_PRESETS.map(preset => ({
    defaultBg: preset.color,
    id: `plush/${preset.id}`,
    name: preset.label,
    pack: 'plush',
    slug: preset.id,
    src: '',
    still: ''
  }))

  const plushShapeItems: BloubCatalogItem[] = BLOU_SHAPES.map(shape => ({
    defaultBg: shape.defaultColor,
    id: `plush/shape-${shape.id}`,
    name: `Plush ${shape.label}`,
    pack: 'plush',
    slug: `shape-${shape.id}`,
    src: '',
    still: ''
  }))

  return [...flatItems, ...presetItems, ...plushShapeItems]
}
