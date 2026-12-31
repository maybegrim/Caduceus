import { Codecs, persistentAtom } from '@/lib/persisted'
import {
  formatWinkfoldSpec,
  isWinkfoldPack,
  isWinkfoldPalette,
  isWinkfoldShape,
  randomWinkfoldSpec,
  resolveWinkfoldSpec,
  type ResolvedWinkfoldSpec,
  type WinkfoldPack,
  type WinkfoldPalette,
  type WinkfoldUiShape
} from '@/lib/winkfold-spec'
import { persistPortalAgentAppearance } from '@/store/portal-agent-avatar-sync'

export interface CaduceusAvatarPrefs {
  defaultPack: 'all' | WinkfoldPack
  defaultShape: WinkfoldUiShape
  defaultPalette: 'auto' | WinkfoldPalette
  seedSalt: number
}

export const DEFAULT_CADUCEUS_AVATAR_PREFS: CaduceusAvatarPrefs = {
  defaultPack: 'all',
  defaultPalette: 'auto',
  defaultShape: 'squircle',
  seedSalt: 0
}

function sanitizeCaduceusAvatarPrefs(value: unknown): CaduceusAvatarPrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return DEFAULT_CADUCEUS_AVATAR_PREFS
  }

  const raw = value as Record<string, unknown>
  const defaultPack: 'all' | WinkfoldPack =
    raw.defaultPack === 'all' || isWinkfoldPack(raw.defaultPack)
      ? raw.defaultPack
      : DEFAULT_CADUCEUS_AVATAR_PREFS.defaultPack
  const defaultShape: WinkfoldUiShape =
    raw.defaultShape === 'rounded'
      ? 'square'
      : isWinkfoldShape(raw.defaultShape)
        ? raw.defaultShape
        : DEFAULT_CADUCEUS_AVATAR_PREFS.defaultShape
  const defaultPalette: 'auto' | WinkfoldPalette =
    raw.defaultPalette === 'auto' || isWinkfoldPalette(raw.defaultPalette)
      ? raw.defaultPalette
      : DEFAULT_CADUCEUS_AVATAR_PREFS.defaultPalette
  const seedSalt =
    typeof raw.seedSalt === 'number' && Number.isFinite(raw.seedSalt) && raw.seedSalt >= 0
      ? Math.trunc(raw.seedSalt)
      : DEFAULT_CADUCEUS_AVATAR_PREFS.seedSalt

  return { defaultPack, defaultPalette, defaultShape, seedSalt }
}

export const $caduceusAvatarPrefs = persistentAtom<CaduceusAvatarPrefs>(
  'caduceus.avatarDefaults.v1',
  DEFAULT_CADUCEUS_AVATAR_PREFS,
  Codecs.json(sanitizeCaduceusAvatarPrefs)
)

export function setCaduceusAvatarPrefs(patch: Partial<CaduceusAvatarPrefs>): CaduceusAvatarPrefs {
  const next = sanitizeCaduceusAvatarPrefs({
    ...$caduceusAvatarPrefs.get(),
    ...patch
  })
  $caduceusAvatarPrefs.set(next)

  return next
}

export function resetCaduceusAvatarPrefs(): CaduceusAvatarPrefs {
  $caduceusAvatarPrefs.set(DEFAULT_CADUCEUS_AVATAR_PREFS)

  return DEFAULT_CADUCEUS_AVATAR_PREFS
}

export function bumpAvatarRandomSeed(): number {
  const current = $caduceusAvatarPrefs.get()
  const nextSalt = current.seedSalt + 1
  $caduceusAvatarPrefs.set({ ...current, seedSalt: nextSalt })

  return nextSalt
}

export function resolvePreviewWinkfoldSpec(seed: string, prefs: CaduceusAvatarPrefs): ResolvedWinkfoldSpec {
  return resolveWinkfoldSpec(seed, null, {
    defaultPack: prefs.defaultPack,
    defaultPalette: prefs.defaultPalette,
    defaultShape: prefs.defaultShape,
    seedSalt: prefs.seedSalt
  })
}

export function randomizeAllRosterAvatars(
  roster: readonly { name: string; connectionId?: string | null }[],
  prefs: CaduceusAvatarPrefs = $caduceusAvatarPrefs.get()
): void {
  if (!Array.isArray(roster) || roster.length === 0) {
    return
  }

  const pack = prefs.defaultPack !== 'all' ? prefs.defaultPack : undefined
  const palette = prefs.defaultPalette !== 'auto' ? prefs.defaultPalette : null
  const used = new Set<string>()

  for (const bot of roster) {
    const name = typeof bot?.name === 'string' ? bot.name.trim() : ''

    if (!name) {
      continue
    }

    let pick = randomWinkfoldSpec(pack)

    if (used.has(pick.avatarId)) {
      pick = randomWinkfoldSpec(pack, pick.avatarId)
    }

    used.add(pick.avatarId)
    const spec = formatWinkfoldSpec({
      pack: pick.pack,
      palette,
      shape: prefs.defaultShape,
      slug: pick.slug
    })
    void persistPortalAgentAppearance(
      { connectionId: bot.connectionId ?? null, profile: name },
      { color: null, shape: spec }
    )
  }
}
