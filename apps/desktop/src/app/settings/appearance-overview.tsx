import './appearance-overview.css'
import '../onboarding/caduceus-customize-wizard.css'

import { useStore } from '@nanostores/react'
import { type ReactNode, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Slider } from '@/components/ui/slider'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { RefreshCw, Upload } from '@/lib/icons'
import { WINKFOLD_PACKS, WINKFOLD_PALETTES, WINKFOLD_SHAPES } from '@/lib/winkfold-spec'
import {
  $caduceusAvatarPrefs,
  bumpAvatarRandomSeed,
  setCaduceusAvatarPrefs
} from '@/store/caduceus-avatar-prefs'
import {
  $caduceusBackground,
  CADUCEUS_BG_PRESETS,
  CADUCEUS_HERMES_ARTWORKS,
  normalizeBackgroundImageFile,
  setCaduceusBackground
} from '@/store/caduceus-background'
import { openCaduceusIntro } from '@/store/caduceus-intro'
import {
  $caduceusChatFollow,
  type CaduceusJumpBehavior,
  setCaduceusChatFollow
} from '@/store/caduceus-chat-follow'
import {
  $caduceusTurnCompanion,
  type CaduceusTurnCompanionSize,
  setCaduceusTurnCompanion
} from '@/store/caduceus-turn-companion'
import { requestAllScrollToBottom } from '@/store/thread-scroll'

import { ColorModeRow } from './appearance-theme-rows'
import { ListRow, SettingsContent, ToggleRow } from './primitives'
import { SettingsCard, SettingsGroup, SettingsPageDescription } from './settings-card'
import { SETTING_IDS, settingElementId } from './settings-manifest'
import {
  SettingsPageSearchField,
  SettingsPageSearchResults,
  type SettingsPageSearchState
} from './settings-page-search'
import { useSettingDeepLink } from './use-setting-deep-link'

const TURN_COMPANION_SIZE_OPTIONS: readonly { id: CaduceusTurnCompanionSize; label: string }[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' }
]

const JUMP_BEHAVIOR_OPTIONS: readonly { id: CaduceusJumpBehavior; label: string }[] = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'instant', label: 'Instant' }
]

const ids = SETTING_IDS.appearance

interface AppearanceOverviewProps {
  typographyLayout?: ReactNode
  chatDisplay?: ReactNode
  extra?: ReactNode
  search: SettingsPageSearchState
}

export function AppearanceOverview({
  typographyLayout,
  chatDisplay,
  extra,
  search
}: AppearanceOverviewProps) {
  const { t } = useI18n()
  const bg = useStore($caduceusBackground)
  const avatarPrefs = useStore($caduceusAvatarPrefs)
  const chatFollow = useStore($caduceusChatFollow)
  const turnCompanion = useStore($caduceusTurnCompanion)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  useSettingDeepLink('config:appearance')

  const handleUploadChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''

    if (!file) {
      return
    }

    setUploadError(null)

    try {
      const dataUrl = await normalizeBackgroundImageFile(file)
      setCaduceusBackground({ preset: 'custom', customImage: dataUrl })
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Failed to load image.')
    }
  }

  return (
    <SettingsContent>
      <SettingsPageDescription className="appearance-overview-intro">
        Customize how Caduceus looks and feels.
      </SettingsPageDescription>
      <SettingsPageSearchField
        onChange={search.setQuery}
        placeholder={t.settings.search.appearancePlaceholder}
        value={search.query}
      />
      {search.isSearching ? (
        <SettingsPageSearchResults
          entries={search.results}
          onSelect={() => search.setQuery('')}
          query={search.query}
        />
      ) : (
        <div className="appearance-overview" data-slot="appearance-overview">
          <div className="caduceus-appearance-banner">
            <div>
              <div className="caduceus-appearance-banner-title">Customize Frontend</div>
              <div className="caduceus-appearance-banner-desc">
                Open the interactive split-view wizard to preview backgrounds, avatars, typography, and chat feel live.
              </div>
            </div>
            <Button onClick={openCaduceusIntro} size="sm" variant="outline">
              Launch Intro Wizard
            </Button>
          </div>

          <section
            aria-label={t.settings.appearance.themeTitle}
            className="appearance-mode-section appearance-make-it-yours"
            id={settingElementId(ids.theme)}
          >
            <div className="portal-section-head global-settings-section-head">
              <h3>{t.settings.appearance.themeTitle}</h3>
              <div className="portal-section-trailing">
                <span className="portal-section-meta">Saved locally</span>
              </div>
            </div>
            <SettingsCard>
              <ColorModeRow />
            </SettingsCard>
          </section>

          <SettingsGroup meta="Saved locally" title="Chat Background">
            <SettingsCard>
              <ListRow
                below={
                  <div className="mt-3 flex flex-col gap-3">
                    <div className="caduceus-intro-bg-grid">
                      {CADUCEUS_BG_PRESETS.map(preset => (
                        <button
                          className="caduceus-intro-bg-card"
                          data-selected={bg.preset === preset.id}
                          key={preset.id}
                          onClick={() => {
                            triggerHaptic('selection')
                            setCaduceusBackground({ preset: preset.id })
                          }}
                          type="button"
                        >
                          <span className="caduceus-intro-bg-title">{preset.label}</span>
                          <span className="caduceus-intro-bg-desc">{preset.description}</span>
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="caduceus-intro-section-label">Hermes Classic Artworks</span>
                      <div className="caduceus-artwork-grid">
                        {CADUCEUS_HERMES_ARTWORKS.map(art => (
                          <button
                            className="caduceus-artwork-card"
                            data-artwork-id={art.id}
                            data-selected={bg.preset === 'hermes-art' && bg.artworkId === art.id}
                            key={art.id}
                            onClick={() => {
                              triggerHaptic('selection')
                              setCaduceusBackground({ artworkId: art.id, preset: 'hermes-art' })
                            }}
                            type="button"
                          >
                            <img alt={art.label} className="caduceus-artwork-img" src={art.thumbUrl} />
                            <span className="caduceus-artwork-label">{art.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {bg.preset === 'custom' && (
                      <div className="flex flex-col gap-3">
                        <input
                          accept="image/*"
                          className="sr-only"
                          onChange={event => void handleUploadChange(event)}
                          ref={fileInputRef}
                          type="file"
                        />
                        <div className="caduceus-intro-actions-row">
                          <Button onClick={() => fileInputRef.current?.click()} size="sm" variant="outline">
                            <Upload className="size-3.5" />
                            Upload Wallpaper
                          </Button>
                          {bg.customImage && (
                            <Button
                              onClick={() => setCaduceusBackground({ customImage: null, preset: 'solid' })}
                              size="sm"
                              variant="ghost"
                            >
                              Clear image
                            </Button>
                          )}
                        </div>
                        {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
                      </div>
                    )}

                    {(bg.preset === 'hermes-art' || bg.preset === 'custom') && (
                      <div className="flex flex-col gap-3">
                        <div className="caduceus-intro-slider-row">
                          <div className="caduceus-intro-slider-head">
                            <span>Chat Window Transparency</span>
                            <span className="caduceus-intro-slider-val">{bg.chatTransparency}%</span>
                          </div>
                          <Slider
                            aria-label="Chat Window Transparency"
                            max={100}
                            min={0}
                            onChange={event => setCaduceusBackground({ chatTransparency: Number(event.target.value) })}
                            step={5}
                            value={bg.chatTransparency}
                          />
                        </div>

                        <div className="caduceus-intro-slider-row">
                          <div className="caduceus-intro-slider-head">
                            <span>Background Blur</span>
                            <span className="caduceus-intro-slider-val">{bg.blur}px</span>
                          </div>
                          <Slider
                            aria-label="Background Blur"
                            max={24}
                            min={0}
                            onChange={event => setCaduceusBackground({ blur: Number(event.target.value) })}
                            step={1}
                            value={bg.blur}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                }
                description="Choose a surface style or custom wallpaper for the chat stage."
                title="Stage Surface"
                wide
              />
            </SettingsCard>
          </SettingsGroup>

          <SettingsGroup meta="Saved locally" title="Default Bot Avatars">
            <SettingsCard>
              <ListRow
                below={
                  <div className="mt-2 caduceus-intro-chip-grid">
                    <button
                      className="caduceus-intro-chip"
                      data-selected={avatarPrefs.defaultPack === 'all'}
                      onClick={() => setCaduceusAvatarPrefs({ defaultPack: 'all' })}
                      type="button"
                    >
                      Mix All
                    </button>
                    {WINKFOLD_PACKS.map(pack => (
                      <button
                        className="caduceus-intro-chip"
                        data-selected={avatarPrefs.defaultPack === pack.id}
                        key={pack.id}
                        onClick={() => setCaduceusAvatarPrefs({ defaultPack: pack.id })}
                        type="button"
                      >
                        {pack.label}
                      </button>
                    ))}
                  </div>
                }
                description={`Default Winkfold artwork pack (${WINKFOLD_PACKS.length} packs) for bots without a custom avatar.`}
                title="Default Pack"
                wide
              />
              <ListRow
                action={
                  <SegmentedControl
                    onChange={shape => {
                      triggerHaptic('selection')
                      setCaduceusAvatarPrefs({ defaultShape: shape })
                    }}
                    options={WINKFOLD_SHAPES.map(shape => ({ id: shape.id, label: shape.label }))}
                    value={avatarPrefs.defaultShape}
                  />
                }
                description="Default silhouette shape for bot avatars."
                title="Default Shape"
              />
              <ListRow
                below={
                  <div className="mt-2 caduceus-intro-chip-grid">
                    <button
                      className="caduceus-intro-chip"
                      data-selected={avatarPrefs.defaultPalette === 'auto'}
                      onClick={() => setCaduceusAvatarPrefs({ defaultPalette: 'auto' })}
                      type="button"
                    >
                      Auto
                    </button>
                    {WINKFOLD_PALETTES.map(palette => (
                      <button
                        className="caduceus-intro-chip"
                        data-selected={avatarPrefs.defaultPalette === palette.id}
                        key={palette.id}
                        onClick={() => setCaduceusAvatarPrefs({ defaultPalette: palette.id })}
                        type="button"
                      >
                        <span className="caduceus-intro-swatch" style={{ backgroundColor: palette.accent }} />
                        {palette.label}
                      </button>
                    ))}
                  </div>
                }
                action={
                  <Button
                    onClick={() => {
                      triggerHaptic('crisp')
                      bumpAvatarRandomSeed()
                    }}
                    size="sm"
                    variant="outline"
                  >
                    <RefreshCw className="size-3.5" />
                    Randomize Avatars
                  </Button>
                }
                description="Color palette for default bot avatars."
                title="Default Palette"
                wide
              />
            </SettingsCard>
          </SettingsGroup>

          <SettingsGroup meta="Saved locally" title="Chat Scrolling & Follow">
            <SettingsCard>
              <ToggleRow
                checked={chatFollow.alwaysFollowLatest}
                description="Automatically snap to and follow incoming messages, even after scrolling up or switching threads."
                label="Always follow latest messages"
                onChange={alwaysFollowLatest => {
                  triggerHaptic('selection')
                  setCaduceusChatFollow({ alwaysFollowLatest })

                  if (alwaysFollowLatest) {
                    requestAllScrollToBottom({ force: true })
                  }
                }}
              />
              <ToggleRow
                checked={chatFollow.followOnSend}
                description="Jump to the bottom whenever you send or steer a message."
                label="Follow on message send"
                onChange={followOnSend => {
                  triggerHaptic('selection')
                  setCaduceusChatFollow({ followOnSend })
                }}
              />
              <ListRow
                action={
                  <SegmentedControl
                    onChange={jumpBehavior => {
                      triggerHaptic('selection')
                      setCaduceusChatFollow({ jumpBehavior })
                    }}
                    options={JUMP_BEHAVIOR_OPTIONS}
                    value={chatFollow.jumpBehavior}
                  />
                }
                description="Animation style when pressing the floating scroll-to-bottom button."
                title="Jump-to-bottom animation"
              />
            </SettingsCard>
          </SettingsGroup>

          <SettingsGroup meta="Saved locally" title="Working Bot Companion">
            <SettingsCard>
              <ToggleRow
                checked={turnCompanion.enabled}
                description="Show the active bot avatar in the left chat margin while it is thinking or streaming."
                label="Show working bot in margin"
                onChange={enabled => {
                  triggerHaptic('selection')
                  setCaduceusTurnCompanion({ enabled })
                }}
              />
              {turnCompanion.enabled && (
                <>
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={size => {
                          triggerHaptic('selection')
                          setCaduceusTurnCompanion({ size })
                        }}
                        options={TURN_COMPANION_SIZE_OPTIONS}
                        value={turnCompanion.size}
                      />
                    }
                    description="Avatar size in the active turn margin."
                    title="Size"
                  />
                  <ToggleRow
                    checked={turnCompanion.floatMotion}
                    description="Subtle vertical breathing motion while the bot is working."
                    label="Gentle float motion"
                    onChange={floatMotion => {
                      triggerHaptic('selection')
                      setCaduceusTurnCompanion({ floatMotion })
                    }}
                  />
                </>
              )}
            </SettingsCard>
          </SettingsGroup>

          {typographyLayout && (
            <SettingsGroup meta="Saved locally" title="Typography & Layout">
              <SettingsCard>{typographyLayout}</SettingsCard>
            </SettingsGroup>
          )}

          {chatDisplay && (
            <SettingsGroup meta="Saved locally" title="Chat Display">
              <SettingsCard>{chatDisplay}</SettingsCard>
            </SettingsGroup>
          )}

          {extra}
        </div>
      )}
    </SettingsContent>
  )
}
