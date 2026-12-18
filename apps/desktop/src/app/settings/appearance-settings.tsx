import { useStore } from '@nanostores/react'
import { type ReactNode, useMemo } from 'react'

import { LanguageSwitcher } from '@/components/language-switcher'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Slider } from '@/components/ui/slider'
import { saveHermesConfig } from '@/hermes'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { Palette } from '@/lib/icons'
import { $chatTextScale, CHAT_TEXT_SCALE_PRESETS, setChatTextScale } from '@/store/chat-text-scale'
import { $composerAutopredict, setComposerAutopredict } from '@/store/composer-autopredict'
import { $embedAllowed, $embedMode, clearEmbedAllowed, type EmbedMode, setEmbedMode } from '@/store/embed-consent'
import { recordIaAction } from '@/store/ia-metrics'
import { themeModePick } from '@/store/ia-metrics-contract'
import { $showModelPricing, setShowModelPricing } from '@/store/model-pricing'
import { notifyError } from '@/store/notifications'
import { $portalDensity, PORTAL_DENSITIES, setPortalDensity } from '@/store/portal-density'
import { $portalReadingWidth, PORTAL_READING_WIDTHS, setPortalReadingWidth } from '@/store/portal-reading-width'
import { $reactionsEnabled, setReactionsEnabled } from '@/store/reactions-enabled'
import { $reasoningCollapsedByDefault, setReasoningCollapsedByDefault } from '@/store/reasoning-disclosure'
import { usePortalShell } from '@/store/shell-variant'
import { $textDirection, setTextDirection, TEXT_DIRECTIONS, type TextDirection } from '@/store/text-direction'
import { $hideThreadTimeline, setHideThreadTimeline } from '@/store/thread-timeline'
import { $hideCodeDiffs, $toolViewMode, setHideCodeDiffs, setToolViewMode } from '@/store/tool-view'
import { TRANSLUCENCY_MAX, TRANSLUCENCY_MIN, TRANSLUCENCY_STEP } from '@/store/translucency'
import { $userBubbleTransparency, setUserBubbleTransparency } from '@/store/user-bubble-transparency'
import { $zoomPercent, setZoomPercent } from '@/store/zoom'
import { useTheme } from '@/themes/context'

import { setHermesConfigCache, useHermesConfigRecord } from '../hooks/use-config-record'

import { appearanceAdvancedCopy, type AppearanceAdvancedCopy, readingWidthLabels } from './appearance-advanced-copy'
import { AppearanceExtraSlot } from './appearance-contrib'
import { AppearanceOverview } from './appearance-overview'
import { appearanceOverviewCopy } from './appearance-overview-copy'
import { appearanceSearchEntries } from './appearance-search'
import { APPEARANCE_SUBPAGES, type AppearanceSubpageId } from './appearance-subpages'
import { ChatFontSetting } from './chat-font-setting'
import { MODE_OPTIONS } from './constants'
import { setNested } from './helpers'
import { ListRow, RowFootnoteAction, SectionHeading, SettingsContent, ToggleRow } from './primitives'
import { SettingsCard, SettingsGroup, SettingsOverview } from './settings-card'
import { SETTING_IDS, settingElementId } from './settings-manifest'
import {
  SettingsPageSearchField,
  SettingsPageSearchResults,
  type SettingsPageSearchState,
  useSettingsPageSearch
} from './settings-page-search'
import { useSettingDeepLink } from './use-setting-deep-link'

const UI_SCALE_PRESETS = ['90', '100', '110', '125', '150', '175'] as const
const ids = SETTING_IDS.appearance
type UiScalePreset = (typeof UI_SCALE_PRESETS)[number]

function matchUiScalePreset(percent: number): UiScalePreset | null {
  return UI_SCALE_PRESETS.find(preset => Number(preset) === percent) ?? null
}

type RowCopy = AppearanceAdvancedCopy[keyof Omit<AppearanceAdvancedCopy, 'groups'>] | undefined

interface RowProps {
  copy?: RowCopy
}

function ResumeLastSessionSetting() {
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
      id={settingElementId(ids.resumeLastSession)}
      label={a.resumeLastSessionTitle}
      onChange={update}
    />
  )
}

function ColorModeSettingRow() {
  const { t } = useI18n()
  const a = t.settings.appearance
  const { mode, setMode } = useTheme()
  const modeOptions = MODE_OPTIONS.map(({ id, icon }) => ({ icon, id, label: t.settings.modeOptions[id].label }))

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('crisp')
            setMode(id)
            const pick = themeModePick(id, mode)
            if (pick) {
              recordIaAction(pick)
            }
          }}
          options={modeOptions}
          value={mode}
        />
      }
      description={a.themeDesc}
      id={settingElementId(ids.theme)}
      title={a.themeTitle}
    />
  )
}

function UiScaleRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const zoomPercent = useStore($zoomPercent)
  const uiScaleOptions = UI_SCALE_PRESETS.map(preset => ({ id: preset, label: `${preset}%` }))
  const matchedScalePreset = matchUiScalePreset(zoomPercent)

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setZoomPercent(Number(id))
          }}
          options={uiScaleOptions}
          value={matchedScalePreset ?? ('' as UiScalePreset)}
        />
      }
      description={copy?.[1] ?? a.uiScaleDesc(zoomPercent)}
      id={settingElementId(ids.uiScale)}
      title={copy?.[0] ?? a.uiScaleTitle}
    />
  )
}

function ChatTextScaleRow({ useOverviewCopy = false }: { useOverviewCopy?: boolean }) {
  const { locale, t } = useI18n()
  const a = t.settings.appearance
  const overview = appearanceOverviewCopy(locale)
  const chatTextScale = useStore($chatTextScale)

  return (
    <ListRow
      action={
        <SegmentedControl
          className={useOverviewCopy ? 'appearance-text-size-control' : undefined}
          onChange={value => {
            triggerHaptic('selection')
            setChatTextScale(Number(value))
          }}
          options={CHAT_TEXT_SCALE_PRESETS.map(value => ({ id: String(value), label: `${value}%` }))}
          value={String(chatTextScale)}
        />
      }
      className={useOverviewCopy ? 'appearance-text-size-row' : undefined}
      description={useOverviewCopy ? overview.sizeDescription : a.chatTextScaleDesc}
      id={settingElementId(ids.chatTextScale)}
      title={useOverviewCopy ? overview.size : a.chatTextScaleTitle}
    />
  )
}

function SpacingRow() {
  const { t, locale } = useI18n()
  const a = t.settings.appearance
  const [title, description] = appearanceAdvancedCopy(locale).density
  const density = useStore($portalDensity)
  const labels = { comfortable: a.sessionDensityComfortable, compact: a.sessionDensityCompact }

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setPortalDensity(id)
          }}
          options={PORTAL_DENSITIES.map(id => ({ id, label: labels[id] }))}
          value={density}
        />
      }
      description={description}
      id={settingElementId(ids.sessionDensity)}
      title={title}
    />
  )
}

function ReadingWidthRow() {
  const { locale } = useI18n()
  const [title, description] = appearanceAdvancedCopy(locale).readingWidth
  const width = useStore($portalReadingWidth)
  const labels = readingWidthLabels(locale)

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setPortalReadingWidth(id)
          }}
          options={PORTAL_READING_WIDTHS.map(id => ({ id, label: labels[id] }))}
          value={width}
        />
      }
      description={description}
      id={settingElementId(ids.readingWidth)}
      title={title}
    />
  )
}

function BubbleRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const userBubbleTransparency = useStore($userBubbleTransparency)

  return (
    <ListRow
      action={
        <div className="flex items-center gap-3">
          <Slider
            aria-label={copy?.[0] ?? a.userBubbleTitle}
            max={TRANSLUCENCY_MAX}
            min={TRANSLUCENCY_MIN}
            onChange={event => {
              triggerHaptic('selection')
              setUserBubbleTransparency(Number(event.target.value))
            }}
            step={TRANSLUCENCY_STEP}
            value={userBubbleTransparency}
          />
          <span className="w-9 text-right text-[length:var(--conversation-caption-font-size)] tabular-nums text-(--ui-text-tertiary)">
            {userBubbleTransparency}%
          </span>
        </div>
      }
      description={copy?.[1] ?? a.userBubbleDesc}
      id={settingElementId(ids.userBubble)}
      title={copy?.[0] ?? a.userBubbleTitle}
    />
  )
}

function LanguageRow({ useOverviewCopy = false }: { useOverviewCopy?: boolean }) {
  const { locale, t, isSavingLocale } = useI18n()
  const overview = appearanceOverviewCopy(locale)

  return (
    <ListRow
      action={<LanguageSwitcher />}
      description={isSavingLocale ? t.language.saving : useOverviewCopy ? overview.languageDescription : t.language.description}
      id={settingElementId(ids.language)}
      title={t.language.label}
    />
  )
}

function TextDirectionRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const textDirection = useStore($textDirection)

  const options = TEXT_DIRECTIONS.map(id => ({
    id,
    label: a.textDirection[id]
  })) satisfies readonly { id: TextDirection; label: string }[]

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setTextDirection(id)
          }}
          options={options}
          value={textDirection}
        />
      }
      description={copy?.[1] ?? a.textDirectionDesc}
      id={settingElementId(ids.textDirection)}
      title={copy?.[0] ?? a.textDirectionTitle}
    />
  )
}

function ToolCallsRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const labels = usePortalShell() ? a.redesign : a
  const toolViewMode = useStore($toolViewMode)

  const options = [
    { id: 'product', label: labels.product },
    { id: 'technical', label: a.technical }
  ] as const

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setToolViewMode(id)
          }}
          options={options}
          value={toolViewMode}
        />
      }
      description={copy?.[1] ?? labels.toolViewDesc}
      id={settingElementId(ids.toolView)}
      title={copy?.[0] ?? labels.toolViewTitle}
    />
  )
}

function HideCodeDiffsRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const hideCodeDiffs = useStore($hideCodeDiffs)

  return (
    <ToggleRow
      checked={hideCodeDiffs}
      description={copy?.[1] ?? a.hideCodeDiffsDesc}
      id={settingElementId(ids.hideCodeDiffs)}
      label={copy?.[0] ?? a.hideCodeDiffsTitle}
      onChange={setHideCodeDiffs}
    />
  )
}

function CollapseThinkingRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const collapsed = useStore($reasoningCollapsedByDefault)

  return (
    <ToggleRow
      checked={collapsed}
      description={copy?.[1] ?? a.reasoningCollapsedDesc}
      id={settingElementId(ids.reasoningCollapsed)}
      label={copy?.[0] ?? a.reasoningCollapsedTitle}
      onChange={setReasoningCollapsedByDefault}
    />
  )
}

function LinkPreviewsRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const labels = usePortalShell() ? a.redesign : a
  const embedMode = useStore($embedMode)
  const embedAllowed = useStore($embedAllowed)

  const options = [
    { id: 'ask', label: a.embedsAsk },
    { id: 'always', label: a.embedsAlways },
    { id: 'off', label: a.embedsOff }
  ] as const satisfies readonly { id: EmbedMode; label: string }[]

  return (
    <ListRow
      action={
        <SegmentedControl
          onChange={id => {
            triggerHaptic('selection')
            setEmbedMode(id)
          }}
          options={options}
          value={embedMode}
        />
      }
      below={
        embedAllowed.length > 0 && (
          <RowFootnoteAction onClick={clearEmbedAllowed}>{a.embedsReset(embedAllowed.length)}</RowFootnoteAction>
        )
      }
      description={copy?.[1] ?? a.embedsDesc}
      id={settingElementId(ids.embeds)}
      title={copy?.[0] ?? labels.embedsTitle}
    />
  )
}

function ReactionsRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const reactionsEnabled = useStore($reactionsEnabled)

  return (
    <ToggleRow
      checked={reactionsEnabled}
      description={copy?.[1] ?? a.reactionsDesc}
      id={settingElementId(ids.reactions)}
      label={copy?.[0] ?? a.reactionsTitle}
      onChange={setReactionsEnabled}
    />
  )
}

function ComposerAutopredictRow() {
  const { t } = useI18n()
  const a = t.settings.appearance
  const enabled = useStore($composerAutopredict)

  return (
    <ToggleRow
      checked={enabled}
      description={a.composerAutopredictDesc}
      id={settingElementId(ids.composerAutopredict)}
      label={a.composerAutopredictTitle}
      onChange={setComposerAutopredict}
    />
  )
}

function ThreadTimelineRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const hidden = useStore($hideThreadTimeline)

  return copy ? (
    <ToggleRow
      checked={!hidden}
      description={copy[1]}
      id={settingElementId(ids.hideThreadTimeline)}
      label={copy[0]}
      onChange={visible => setHideThreadTimeline(!visible)}
    />
  ) : (
    <ToggleRow
      checked={hidden}
      description={a.hideThreadTimelineDesc}
      id={settingElementId(ids.hideThreadTimeline)}
      label={a.hideThreadTimelineTitle}
      onChange={setHideThreadTimeline}
    />
  )
}

function ModelPricingRow({ copy }: RowProps) {
  const { t } = useI18n()
  const a = t.settings.appearance
  const showModelPricing = useStore($showModelPricing)

  return (
    <ToggleRow
      checked={showModelPricing}
      description={copy?.[1] ?? a.modelPricingDesc}
      id={settingElementId(ids.modelPricing)}
      label={copy?.[0] ?? a.modelPricingTitle}
      onChange={setShowModelPricing}
    />
  )
}

function TypographyLayoutRows() {
  const { locale } = useI18n()
  const copy = appearanceAdvancedCopy(locale)

  return (
    <>
      <UiScaleRow copy={copy.interfaceScale} />
      <ChatTextScaleRow useOverviewCopy />
      <div id={settingElementId(ids.chatFont)}>
        <ChatFontSetting />
      </div>
      <ReadingWidthRow />
      <SpacingRow />
      <BubbleRow copy={copy.bubble} />
      <LanguageRow useOverviewCopy />
      <TextDirectionRow copy={copy.textDirection} />
    </>
  )
}

function ChatDisplayRows() {
  const { locale } = useI18n()
  const copy = appearanceAdvancedCopy(locale)

  return (
    <>
      <ToolCallsRow copy={copy.toolCalls} />
      <HideCodeDiffsRow copy={copy.hideCodeDiffs} />
      <CollapseThinkingRow copy={copy.collapseThinking} />
      <LinkPreviewsRow copy={copy.linkPreviews} />
      <ReactionsRow copy={copy.reactions} />
      <ComposerAutopredictRow />
      <ThreadTimelineRow copy={copy.timeline} />
      <ModelPricingRow copy={copy.pricing} />
      <ResumeLastSessionSetting />
    </>
  )
}

interface AppearanceSettingsProps {
  subpage?: string
}

export function AppearanceSettings({ subpage }: AppearanceSettingsProps = {}) {
  const redesign = usePortalShell()
  const { locale, t } = useI18n()
  const entries = useMemo(() => appearanceSearchEntries(t, locale, redesign), [locale, redesign, t])
  const search = useSettingsPageSearch(entries)

  if (subpage === undefined || subpage === 'general') {
    return (
      <AppearanceOverview
        chatDisplay={<ChatDisplayRows />}
        extra={<AppearanceExtraSlot />}
        search={search}
        typographyLayout={<TypographyLayoutRows />}
      />
    )
  }

  return <AppearanceSettingsDetail search={search} subpage={subpage} />
}

interface AppearanceSettingsDetailProps extends AppearanceSettingsProps {
  search: SettingsPageSearchState
}

function AppearanceSettingsDetail({ search, subpage }: AppearanceSettingsDetailProps) {
  const { t } = useI18n()
  const redesign = usePortalShell()
  const a = t.settings.appearance
  const show = (id: AppearanceSubpageId) => subpage === undefined || subpage === id

  useSettingDeepLink('config:appearance', page => page !== undefined && show(page as AppearanceSubpageId))

  const bodyRows = (
    <>
      {show('general') && <LanguageRow />}
      {show('theme') && <ColorModeSettingRow />}
      {show('typography') && (
        <>
          <UiScaleRow />
          <ChatTextScaleRow />
          <div id={settingElementId(ids.chatFont)}>
            <ChatFontSetting />
          </div>
        </>
      )}
      {show('window-layout') && (
        <>
          <SpacingRow />
          <ReadingWidthRow />
        </>
      )}
      {show('chat-display') && (
        <>
          <BubbleRow />
          <TextDirectionRow />
          <ThreadTimelineRow />
          <ComposerAutopredictRow />
          <ReactionsRow />
          <ToolCallsRow />
          <HideCodeDiffsRow />
          <CollapseThinkingRow />
          <LinkPreviewsRow />
        </>
      )}
      {show('general') && (
        <>
          <ModelPricingRow />
          <ResumeLastSessionSetting />
        </>
      )}
    </>
  )

  if (redesign && subpage !== undefined) {
    const page = APPEARANCE_SUBPAGES.find(entry => entry.id === subpage)

    return (
      <SettingsContent>
        <AppearanceSearchScope placeholder={t.settings.search.appearancePlaceholder} search={search}>
          <SettingsOverview>
            <SettingsGroup title={page ? t.settings.subpages[page.labelKey] : a.title}>
              <SettingsCard>{bodyRows}</SettingsCard>
            </SettingsGroup>
          </SettingsOverview>
        </AppearanceSearchScope>
      </SettingsContent>
    )
  }

  return (
    <SettingsContent>
      <AppearanceSearchScope placeholder={t.settings.search.appearancePlaceholder} search={search}>
        <div>
          {subpage === undefined && (
            <>
              <SectionHeading icon={Palette} title={a.title} />
              <p className="max-w-2xl text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)">
                {a.intro}
              </p>
            </>
          )}
          <div className={subpage === undefined ? 'mt-2' : undefined}>{bodyRows}</div>
        </div>
        {subpage === undefined && <AppearanceExtraSlot />}
      </AppearanceSearchScope>
    </SettingsContent>
  )
}

function AppearanceSearchScope({
  children,
  placeholder,
  search
}: {
  children: ReactNode
  placeholder: string
  search: SettingsPageSearchState
}) {
  return (
    <>
      <SettingsPageSearchField onChange={search.setQuery} placeholder={placeholder} value={search.query} />
      {search.isSearching ? (
        <SettingsPageSearchResults entries={search.results} onSelect={() => search.setQuery('')} query={search.query} />
      ) : (
        children
      )}
    </>
  )
}
