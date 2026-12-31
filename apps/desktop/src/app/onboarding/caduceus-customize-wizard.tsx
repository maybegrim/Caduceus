import './caduceus-customize-wizard.css'

import { useStore } from '@nanostores/react'
import { type CSSProperties, useEffect, useId, useRef, useState } from 'react'

import { BrandMark } from '@/components/brand-mark'
import { LanguageSwitcher } from '@/components/language-switcher'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Slider } from '@/components/ui/slider'
import { WinkfoldAvatar } from '@/components/ui/winkfold-avatar'
import { saveHermesConfig } from '@/hermes'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { RefreshCw, Upload, X } from '@/lib/icons'
import {
  formatWinkfoldSpec,
  isNativeColorWinkfoldPack,
  WINKFOLD_PACKS,
  WINKFOLD_PALETTES,
  WINKFOLD_SHAPES
} from '@/lib/winkfold-spec'
import { $lastRoster } from '@/plugins/hermes-bots/data'
import {
  $caduceusAvatarPrefs,
  bumpAvatarRandomSeed,
  randomizeAllRosterAvatars,
  resetCaduceusAvatarPrefs,
  resolvePreviewWinkfoldSpec,
  setCaduceusAvatarPrefs
} from '@/store/caduceus-avatar-prefs'
import {
  $caduceusBackground,
  CADUCEUS_BG_PRESETS,
  CADUCEUS_HERMES_ARTWORKS,
  caduceusBackgroundStyle,
  normalizeBackgroundImageFile,
  resetCaduceusBackground,
  setCaduceusBackground
} from '@/store/caduceus-background'
import { $caduceusIntroOpen, completeCaduceusIntro, dismissCaduceusIntro } from '@/store/caduceus-intro'
import {
  $caduceusChatFollow,
  type CaduceusJumpBehavior,
  resetCaduceusChatFollow,
  setCaduceusChatFollow
} from '@/store/caduceus-chat-follow'
import {
  $caduceusTurnCompanion,
  type CaduceusTurnCompanionSize,
  resetCaduceusTurnCompanion,
  setCaduceusTurnCompanion
} from '@/store/caduceus-turn-companion'
import { requestAllScrollToBottom } from '@/store/thread-scroll'
import { $chatTextScale, CHAT_TEXT_SCALE_PRESETS, setChatTextScale } from '@/store/chat-text-scale'
import { $composerAutopredict, setComposerAutopredict } from '@/store/composer-autopredict'
import { $embedMode, type EmbedMode, setEmbedMode } from '@/store/embed-consent'
import { $showModelPricing, setShowModelPricing } from '@/store/model-pricing'
import { notifyError } from '@/store/notifications'
import { $portalDensity, PORTAL_DENSITIES, setPortalDensity } from '@/store/portal-density'
import { $portalReadingWidth, PORTAL_READING_WIDTHS, setPortalReadingWidth } from '@/store/portal-reading-width'
import { $reactionsEnabled, setReactionsEnabled } from '@/store/reactions-enabled'
import { $reasoningCollapsedByDefault, setReasoningCollapsedByDefault } from '@/store/reasoning-disclosure'
import { $textDirection, setTextDirection, TEXT_DIRECTIONS, type TextDirection } from '@/store/text-direction'
import { $hideThreadTimeline, setHideThreadTimeline } from '@/store/thread-timeline'
import { $hideCodeDiffs, $toolViewMode, setHideCodeDiffs, setToolViewMode } from '@/store/tool-view'
import { $userBubbleTransparency, setUserBubbleTransparency } from '@/store/user-bubble-transparency'
import { $zoomPercent, setZoomPercent } from '@/store/zoom'
import { useTheme } from '@/themes/context'

import { setHermesConfigCache, useHermesConfigRecord } from '../hooks/use-config-record'
import { readingWidthLabels } from '../settings/appearance-advanced-copy'
import { ColorModeRow } from '../settings/appearance-theme-rows'
import { ChatFontSetting } from '../settings/chat-font-setting'
import { setNested } from '../settings/helpers'
import { ListRow, ToggleRow } from '../settings/primitives'

type WizardTab = 'look' | 'avatars' | 'typography' | 'chat'

const WIZARD_TABS: readonly { id: WizardTab; label: string }[] = [
  { id: 'look', label: 'Look & Theme' },
  { id: 'avatars', label: 'Bot Avatars' },
  { id: 'typography', label: 'Typography' },
  { id: 'chat', label: 'Chat Feel' }
]

const UI_SCALE_PRESETS = ['90', '100', '110', '125', '150', '175'] as const

interface PreviewBot {
  id: string
  name: string
  meta: string
  pinned: boolean
  threads: readonly string[]
}

const PREVIEW_BOTS: readonly PreviewBot[] = [
  {
    id: 'hermes',
    name: 'Hermes',
    meta: 'Pinned',
    pinned: true,
    threads: ['Design review notes', 'Release checklist']
  },
  {
    id: 'atlas',
    name: 'Atlas',
    meta: 'Assistant',
    pinned: false,
    threads: ['Refactor sidebar spine', 'Gateway health check']
  }
]

function WizardResumeLastSessionRow() {
  const { t } = useI18n()
  const a = t.settings.appearance
  const configQuery = useHermesConfigRecord()
  const config = configQuery.data
  const writeScope = configQuery.writeScope
  const checked = (config?.display as { resume_last_session?: unknown } | undefined)?.resume_last_session !== false

  const update = (on: boolean) => {
    if (!config) {
      return
    }

    const next = setNested(config, 'display.resume_last_session', on)
    setHermesConfigCache(next)
    void saveHermesConfig(setNested({}, 'display.resume_last_session', on), writeScope)
      .then(result => {
        if (!result.ok) {
          throw new Error(t.settings.config.autosaveFailed)
        }
      })
      .catch(error => {
        setHermesConfigCache(config)
        notifyError(error, t.settings.config.autosaveFailed)
      })
  }

  return (
    <ToggleRow
      checked={checked}
      description={a.resumeLastSessionDesc}
      disabled={!config}
      label={a.resumeLastSessionTitle}
      onChange={update}
    />
  )
}

export function CaduceusCustomizeWizard() {
  const open = useStore($caduceusIntroOpen)
  const bg = useStore($caduceusBackground)
  const avatarPrefs = useStore($caduceusAvatarPrefs)
  const chatFollow = useStore($caduceusChatFollow)
  const turnCompanion = useStore($caduceusTurnCompanion)
  const bubbleTransparency = useStore($userBubbleTransparency)
  const zoomPercent = useStore($zoomPercent)
  const chatTextScale = useStore($chatTextScale)
  const readingWidth = useStore($portalReadingWidth)
  const density = useStore($portalDensity)
  const textDirection = useStore($textDirection)
  const toolViewMode = useStore($toolViewMode)
  const hideCodeDiffs = useStore($hideCodeDiffs)
  const reasoningCollapsed = useStore($reasoningCollapsedByDefault)
  const embedMode = useStore($embedMode)
  const reactionsEnabled = useStore($reactionsEnabled)
  const composerAutopredict = useStore($composerAutopredict)
  const hideThreadTimeline = useStore($hideThreadTimeline)
  const showModelPricing = useStore($showModelPricing)

  const { locale, t, isSavingLocale } = useI18n()
  const { setMode } = useTheme()
  const a = t.settings.appearance
  const widthLabels = readingWidthLabels(locale)

  const titleId = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<WizardTab>('look')
  const [activeBotId, setActiveBotId] = useState<string>('hermes')
  const [applyFeedback, setApplyFeedback] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        dismissCaduceusIntro()
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) {
    return null
  }

  const hermesPreview = resolvePreviewWinkfoldSpec('hermes', avatarPrefs)
  const atlasPreview = resolvePreviewWinkfoldSpec('atlas', avatarPrefs)
  const activeBot = PREVIEW_BOTS.find(bot => bot.id === activeBotId) ?? PREVIEW_BOTS[0]!
  const activeSpec = activeBot.id === 'hermes' ? hermesPreview : atlasPreview

  const previewStageStyle: CSSProperties = {
    ...caduceusBackgroundStyle(bg, activeSpec.accentColor),
    ['--hb-bot-accent' as string]: activeSpec.accentColor,
    ['--caduceus-preview-bubble-alpha' as string]: `${Math.max(0, 100 - bubbleTransparency)}%`
  }

  const previewTextStyle: CSSProperties = {
    fontSize: `${Math.round((13 * chatTextScale) / 100)}px`
  }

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

  const handleApplyToRoster = () => {
    const roster = $lastRoster.get().map(row => ({
      connectionId: row.connectionId ?? null,
      name: row.name
    }))
    void randomizeAllRosterAvatars(roster, avatarPrefs)
    setApplyFeedback(
      roster.length > 0 ? `Updated ${roster.length} bot${roster.length === 1 ? '' : 's'}.` : 'Saved defaults for new bots.'
    )
  }

  const handleResetDefaults = () => {
    triggerHaptic('selection')
    setMode('system')
    resetCaduceusBackground()
    resetCaduceusAvatarPrefs()
    resetCaduceusChatFollow()
    resetCaduceusTurnCompanion()
    setUserBubbleTransparency(0)
    setZoomPercent(100)
    setChatTextScale(110)
    setPortalReadingWidth('comfortable')
    setPortalDensity('comfortable')
    setTextDirection('auto')
    setToolViewMode('product')
    setHideCodeDiffs(false)
    setReasoningCollapsedByDefault(true)
    setEmbedMode('ask')
    setReactionsEnabled(true)
    setComposerAutopredict(true)
    setHideThreadTimeline(false)
    setShowModelPricing(false)
    setApplyFeedback(null)
    setUploadError(null)
  }

  return (
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className="caduceus-intro-scrim"
      data-testid="caduceus-customize-wizard"
      role="dialog"
    >
      <div className="caduceus-intro-shell">
        <header className="caduceus-intro-header">
          <div className="caduceus-intro-brand">
            <BrandMark className="size-8 shrink-0" />
            <div>
              <h2 className="caduceus-intro-title" id={titleId}>
                Customize Caduceus
              </h2>
              <p className="caduceus-intro-subtitle">
                Make your frontend yours — every tweak previews live and can be changed anytime in Settings.
              </p>
            </div>
          </div>
          <button
            aria-label="Close customization wizard"
            className="caduceus-intro-close"
            onClick={dismissCaduceusIntro}
            type="button"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="caduceus-intro-body">
          <div className="caduceus-intro-controls-pane">
            <nav aria-label="Customization sections" className="caduceus-intro-tabs" role="tablist">
              {WIZARD_TABS.map(item => (
                <button
                  aria-selected={tab === item.id}
                  className="caduceus-intro-tab"
                  data-active={tab === item.id}
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  role="tab"
                  type="button"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="caduceus-intro-scroll">
              {tab === 'look' && (
                <>
                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Color Mode</span>
                    <ColorModeRow />
                  </div>

                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Chat Background</span>
                    <div className="caduceus-intro-bg-grid">
                      {CADUCEUS_BG_PRESETS.map(preset => (
                        <button
                          className="caduceus-intro-bg-card"
                          data-bg-preset={preset.id}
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

                    <div className="caduceus-intro-section">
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
                      <div className="caduceus-intro-section">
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
                      <div className="caduceus-intro-section">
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

                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Message Bubbles</span>
                    <div className="caduceus-intro-slider-row">
                      <div className="caduceus-intro-slider-head">
                        <span>User Bubble Transparency</span>
                        <span className="caduceus-intro-slider-val">{bubbleTransparency}%</span>
                      </div>
                      <Slider
                        aria-label="User Bubble Transparency"
                        max={100}
                        min={0}
                        onChange={event => setUserBubbleTransparency(Number(event.target.value))}
                        step={5}
                        value={bubbleTransparency}
                      />
                    </div>
                  </div>
                </>
              )}

              {tab === 'avatars' && (
                <>
                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Default Avatar Pack</span>
                    <div className="caduceus-intro-chip-grid" data-slot="caduceus-default-pack-grid">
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
                  </div>

                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Default Shape</span>
                    <SegmentedControl
                      onChange={shape => {
                        triggerHaptic('selection')
                        setCaduceusAvatarPrefs({ defaultShape: shape })
                      }}
                      options={WINKFOLD_SHAPES.map(shape => ({ id: shape.id, label: shape.label }))}
                      value={avatarPrefs.defaultShape}
                    />
                  </div>

                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Default Palette</span>
                    <div className="caduceus-intro-chip-grid">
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
                  </div>

                  <div className="caduceus-intro-section">
                    <span className="caduceus-intro-section-label">Actions</span>
                    <div className="caduceus-intro-actions-row">
                      <Button
                        onClick={() => {
                          triggerHaptic('crisp')
                          bumpAvatarRandomSeed()
                          setApplyFeedback(null)
                        }}
                        size="sm"
                        variant="outline"
                      >
                        <RefreshCw className="size-3.5" />
                        Randomize Avatars
                      </Button>
                      <Button onClick={handleApplyToRoster} size="sm" variant="secondary">
                        Apply new defaults to all existing bots
                      </Button>
                    </div>
                    {applyFeedback && <p className="caduceus-intro-feedback">{applyFeedback}</p>}
                  </div>
                </>
              )}

              {tab === 'typography' && (
                <>
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={id => setZoomPercent(Number(id))}
                        options={UI_SCALE_PRESETS.map(preset => ({ id: preset, label: `${preset}%` }))}
                        value={
                          UI_SCALE_PRESETS.find(preset => Number(preset) === zoomPercent) ??
                          ('' as (typeof UI_SCALE_PRESETS)[number])
                        }
                      />
                    }
                    description={a.uiScaleDesc(zoomPercent)}
                    title="Interface Scale"
                  />
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={value => setChatTextScale(Number(value))}
                        options={CHAT_TEXT_SCALE_PRESETS.map(value => ({ id: String(value), label: `${value}%` }))}
                        value={String(chatTextScale)}
                      />
                    }
                    description={a.chatTextScaleDesc}
                    title="Chat Text Size"
                  />
                  <ChatFontSetting />
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={setPortalReadingWidth}
                        options={PORTAL_READING_WIDTHS.map(id => ({ id, label: widthLabels[id] }))}
                        value={readingWidth}
                      />
                    }
                    title="Reading Width"
                  />
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={setPortalDensity}
                        options={PORTAL_DENSITIES.map(id => ({
                          id,
                          label: id === 'compact' ? a.sessionDensityCompact : a.sessionDensityComfortable
                        }))}
                        value={density}
                      />
                    }
                    title="Spacing"
                  />
                  <ListRow
                    action={<LanguageSwitcher />}
                    description={isSavingLocale ? t.language.saving : t.language.description}
                    title={t.language.label}
                  />
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={setTextDirection}
                        options={TEXT_DIRECTIONS.map(id => ({
                          id,
                          label: a.textDirection[id]
                        })) as readonly { id: TextDirection; label: string }[]}
                        value={textDirection}
                      />
                    }
                    description={a.textDirectionDesc}
                    title={a.textDirectionTitle}
                  />
                </>
              )}

              {tab === 'chat' && (
                <>
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={setToolViewMode}
                        options={[
                          { id: 'product', label: a.redesign.product },
                          { id: 'technical', label: a.technical }
                        ]}
                        value={toolViewMode}
                      />
                    }
                    description={a.redesign.toolViewDesc}
                    title={a.redesign.toolViewTitle}
                  />
                  <ToggleRow
                    checked={hideCodeDiffs}
                    description={a.hideCodeDiffsDesc}
                    label={a.hideCodeDiffsTitle}
                    onChange={setHideCodeDiffs}
                  />
                  <ToggleRow
                    checked={reasoningCollapsed}
                    description={a.reasoningCollapsedDesc}
                    label={a.reasoningCollapsedTitle}
                    onChange={setReasoningCollapsedByDefault}
                  />
                  <ListRow
                    action={
                      <SegmentedControl
                        onChange={setEmbedMode}
                        options={[
                          { id: 'ask', label: a.embedsAsk },
                          { id: 'always', label: a.embedsAlways },
                          { id: 'off', label: a.embedsOff }
                        ] as readonly { id: EmbedMode; label: string }[]}
                        value={embedMode}
                      />
                    }
                    description={a.embedsDesc}
                    title={a.redesign.embedsTitle}
                  />
                  <ToggleRow
                    checked={reactionsEnabled}
                    description={a.reactionsDesc}
                    label={a.reactionsTitle}
                    onChange={setReactionsEnabled}
                  />
                  <ToggleRow
                    checked={composerAutopredict}
                    description={a.composerAutopredictDesc}
                    label={a.composerAutopredictTitle}
                    onChange={setComposerAutopredict}
                  />
                  <ToggleRow
                    checked={!hideThreadTimeline}
                    description={a.hideThreadTimelineDesc}
                    label="Thread Timeline"
                    onChange={visible => setHideThreadTimeline(!visible)}
                  />
                  <ToggleRow
                    checked={showModelPricing}
                    description={a.modelPricingDesc}
                    label={a.modelPricingTitle}
                    onChange={setShowModelPricing}
                  />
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
                        options={
                          [
                            { id: 'smooth', label: 'Smooth' },
                            { id: 'instant', label: 'Instant' }
                          ] as readonly { id: CaduceusJumpBehavior; label: string }[]
                        }
                        value={chatFollow.jumpBehavior}
                      />
                    }
                    description="Animation style when pressing the floating scroll-to-bottom button."
                    title="Jump-to-bottom animation"
                  />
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
                            options={
                              [
                                { id: 'compact', label: 'Compact' },
                                { id: 'medium', label: 'Medium' },
                                { id: 'large', label: 'Large' }
                              ] as readonly { id: CaduceusTurnCompanionSize; label: string }[]
                            }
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
                  <WizardResumeLastSessionRow />
                </>
              )}
            </div>
          </div>

          <div className="caduceus-intro-preview-pane">
            <div className="caduceus-intro-preview-label">
              <span>Live Preview</span>
              <span>Click a bot to preview accent & glow</span>
            </div>

            <div className="caduceus-preview-window" data-testid="caduceus-live-preview">
              <div className="caduceus-preview-rail">
                <div className="caduceus-preview-rail-dot" data-active="true" />
                <div className="caduceus-preview-rail-dot" />
                <div className="caduceus-preview-rail-dot" />
              </div>

              <div className="caduceus-preview-sidebar">
                <span className="caduceus-preview-sidebar-heading">Bots</span>
                {PREVIEW_BOTS.map(bot => {
                  const spec = bot.id === 'hermes' ? hermesPreview : atlasPreview
                  const specString = formatWinkfoldSpec({
                    avatarId: spec.avatarId,
                    pack: spec.pack,
                    palette: spec.palette,
                    shape: spec.shape,
                    slug: spec.slug
                  })

                  return (
                    <div key={bot.id}>
                      <button
                        className="caduceus-preview-bot-btn"
                        data-active={activeBot.id === bot.id}
                        data-preview-bot={bot.id}
                        onClick={() => setActiveBotId(bot.id)}
                        type="button"
                      >
                        <WinkfoldAvatar
                          color={spec.palette || isNativeColorWinkfoldPack(spec.pack) ? null : spec.accentColor}
                          interactive={false}
                          name={bot.name}
                          palette={spec.palette ?? null}
                          shape={specString}
                          size={bot.pinned ? 44 : 34}
                        />
                        <div className="min-w-0">
                          <div className="caduceus-preview-bot-name">{bot.name}</div>
                          <div className="caduceus-preview-bot-meta">{bot.meta}</div>
                        </div>
                      </button>

                      {!bot.pinned && (
                        <div className="caduceus-preview-threads">
                          <svg
                            aria-hidden
                            className="caduceus-preview-thread-spine"
                            preserveAspectRatio="none"
                            viewBox="0 0 12 48"
                          >
                            <path
                              d="M 2 0 L 2 34 Q 2 40 8 40 L 12 40 M 2 14 Q 2 18 8 18 L 12 18"
                              fill="none"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeWidth="1.25"
                            />
                          </svg>
                          {bot.threads.map((thread, idx) => (
                            <div
                              className="caduceus-preview-thread-item"
                              data-active={activeBot.id === bot.id && idx === 0}
                              key={thread}
                            >
                              {thread}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <div
                className="caduceus-preview-stage"
                data-caduceus-bg={bg.preset}
                data-testid="caduceus-preview-stage"
                dir={textDirection === 'auto' ? undefined : textDirection}
                style={previewStageStyle}
              >
                <div className="caduceus-preview-stage-bg" />

                <div className="caduceus-preview-topbar">
                  <WinkfoldAvatar
                    color={
                      activeSpec.palette || isNativeColorWinkfoldPack(activeSpec.pack) ? null : activeSpec.accentColor
                    }
                    interactive={false}
                    name={activeBot.name}
                    palette={activeSpec.palette ?? null}
                    shape={formatWinkfoldSpec({
                      avatarId: activeSpec.avatarId,
                      pack: activeSpec.pack,
                      palette: activeSpec.palette,
                      shape: activeSpec.shape,
                      slug: activeSpec.slug
                    })}
                    size={22}
                  />
                  <span className="text-xs font-semibold">{activeBot.name}</span>
                </div>

                <div className="caduceus-preview-messages" data-width={readingWidth} style={previewTextStyle}>
                  <div className="caduceus-preview-user-bubble" data-testid="caduceus-preview-user-bubble">
                    Can you summarize today’s workspace changes and check the build?
                  </div>

                  <div className="caduceus-preview-assistant">
                    <div className="caduceus-preview-meta-chip">
                      <span>{reasoningCollapsed ? 'Thought for 2s (collapsed)' : 'Thinking'}</span>
                    </div>
                    {!reasoningCollapsed && (
                      <div className="caduceus-preview-thinking-body">
                        Inspecting recent git diff and verifying build output before replying.
                      </div>
                    )}
                    <div className="caduceus-preview-meta-chip">
                      <span>
                        {toolViewMode === 'technical' ? 'terminal · git status --short (exit 0)' : 'Checked workspace status'}
                      </span>
                    </div>
                    <p>
                      Everything looks clean — your theme, background, and bot avatar preferences update immediately across
                      the workspace.
                    </p>
                  </div>
                </div>

                <div className="caduceus-preview-composer-wrap">
                  <div className="caduceus-preview-composer">
                    <span>Message {activeBot.name}</span>
                    <span>Enter</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <footer className="caduceus-intro-footer">
          <Button onClick={handleResetDefaults} size="sm" variant="ghost">
            Reset Defaults
          </Button>
          <div className="caduceus-intro-footer-right">
            <Button onClick={dismissCaduceusIntro} size="sm" variant="outline">
              Skip
            </Button>
            <Button onClick={completeCaduceusIntro} size="sm">
              Done — Start Using Caduceus
            </Button>
          </div>
        </footer>
      </div>
    </div>
  )
}
