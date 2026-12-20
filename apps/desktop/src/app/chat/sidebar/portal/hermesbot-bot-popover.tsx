import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { autoDescribeBot, openBotTerminal } from '@/api/bot-brain-ops'
import { getCronJobs } from '@/api/cron'
import { agentPageHref } from '@/app/agent-settings/landing'
import { startSimplifiedAgentSession } from '@/app/chat/sidebar/simplified-new-session-model'
import { CRON_ROUTE } from '@/app/routes'
import { selectRoutine } from '@/app/routines/routines-store'
import { AgentOrb } from '@/components/ui/agent-orb'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PopoverContent } from '@/components/ui/popover'
import { WinkfoldAvatarPicker } from '@/components/ui/winkfold-avatar-picker'
import type { ChatHeaderIdentity } from '@/lib/chat-header-identity'
import { Activity, Brain, Clock, Download, Loader2, MessageSquarePlus, Palette, Pin, Settings, Terminal, X } from '@/lib/icons'
import { HermesBotBrainTab } from './hermesbot-bot-brain-tab'
import { isBotPinnedInSidebar } from './hermesbot-pinned-bots'
import { $botMeta, $lastRoster, saveBotMeta } from '@/plugins/hermes-bots/data'
import { botRosterMeta } from '@/plugins/hermes-bots/routing'
import { hydrateRosterBot } from '@/plugins/hermes-bots/row-helpers'
import { refreshFleetRoster } from '@/store/fleet-roster'
import { notify, notifyError } from '@/store/notifications'
import { $portalAgentAvatars, portalAgentAvatarKey, resolvePortalAgentAvatar, setPortalAgentAvatar } from '@/store/portal-agent-avatar'
import { $profileColors, normalizeProfileKey, setProfileColor } from '@/store/profile'
import { runExportProfileFlow } from '@/store/profile-share'

interface HermesBotCustomizePopoverProps {
  identity: ChatHeaderIdentity
  onClose: () => void
}

export function HermesBotCustomizePopover({ identity, onClose }: HermesBotCustomizePopoverProps) {
  const navigate = useNavigate()
  const roster = useStore($lastRoster)
  const botMetaMap = useStore($botMeta)
  const portalAvatars = useStore($portalAgentAvatars)
  const profileColors = useStore($profileColors)

  const profile = identity.profile || 'default'
  const connectionId = identity.connectionId ?? null

  const bot = hydrateRosterBot(
    {
      name: profile,
      connectionId: connectionId ?? undefined,
      targetProfile: profile,
      sourceScoped: Boolean(connectionId)
    },
    roster
  )
  const meta = botRosterMeta(bot, botMetaMap)
  const resolvedAvatar = resolvePortalAgentAvatar(profile, portalAvatars, profileColors, undefined, connectionId)
  const normalizedProfile = normalizeProfileKey(profile)
  const scopedKey = portalAgentAvatarKey(normalizedProfile, connectionId)
  const isLocalScope = !connectionId || connectionId.trim() === '' || connectionId.trim() === 'local'
  const storedColor = portalAvatars[scopedKey]?.color?.trim() || ''
  const profileSavedColor = isLocalScope ? (profileColors[normalizedProfile]?.trim() || '') : ''
  const explicitSavedColor = meta?.color?.trim() || storedColor || profileSavedColor || null

  const initialTitle = meta?.title?.trim() || ''
  const initialDescription = (meta?.description ?? bot.description ?? '').trim()
  const isPinned = isBotPinnedInSidebar({ profile }, bot, meta)

  const [tab, setTab] = useState<'avatar' | 'brain' | 'profile'>('profile')
  const [title, setTitle] = useState(initialTitle)
  const [description, setDescription] = useState(initialDescription)
  const [saving, setSaving] = useState(false)
  const [activeRoutinesCount, setActiveRoutinesCount] = useState<number | null>(null)
  const [describing, setDescribing] = useState(false)
  const [openingTerminal, setOpeningTerminal] = useState(false)
  const scope = connectionId ? { connectionId, profile } : { profile }

  useEffect(() => {
    setTitle(initialTitle)
    setDescription(initialDescription)
  }, [initialDescription, initialTitle, profile])

  useEffect(() => {
    let cancelled = false
    setActiveRoutinesCount(null)

    void getCronJobs(profile)
      .then(jobs => {
        if (!cancelled && Array.isArray(jobs)) {
          setActiveRoutinesCount(jobs.filter(job => job.enabled !== false).length)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setActiveRoutinesCount(null)
        }
      })

    return () => {
      cancelled = true
    }
  }, [profile])

  const dirty = title.trim() !== initialTitle || description.trim() !== initialDescription

  const handleSaveProfile = async () => {
    setSaving(true)

    try {
      await saveBotMeta(bot, {
        title: title.trim() || undefined,
        description: description.trim() || undefined
      })
    } finally {
      setSaving(false)
    }
  }

  const handleShapeChange = (nextShape: string) => {
    setPortalAgentAvatar(profile, { shape: nextShape }, connectionId)
    void saveBotMeta(bot, { shape: nextShape, custom: true })
  }

  const handleColorChange = (nextColor: string) => {
    const cleaned = nextColor.trim()

    if (!cleaned) {
      setPortalAgentAvatar(profile, { color: null }, connectionId)

      if (!connectionId || connectionId === 'local') {
        setProfileColor(profile, null)
      }

      void saveBotMeta(bot, { color: undefined, custom: true })

      return
    }

    setPortalAgentAvatar(profile, { color: cleaned }, connectionId)

    if (!connectionId || connectionId === 'local') {
      setProfileColor(profile, cleaned)
    }

    void saveBotMeta(bot, { color: cleaned, custom: true })
  }

  const handleNewThread = () => {
    startSimplifiedAgentSession({
      connectionId,
      profile,
      targetProfile: profile
    })
    onClose()
  }

  const handleOpenSettings = () => {
    onClose()
    void navigate(agentPageHref({ connectionId, profile }))
  }

  const handleOpenRoutines = () => {
    selectRoutine(null)
    onClose()
    void navigate(CRON_ROUTE)
  }

  const handleExportBot = () => {
    void runExportProfileFlow(profile, { connectionId })
  }

  const handleOpenTerminal = async () => {
    if (openingTerminal) {
      return
    }

    setOpeningTerminal(true)

    try {
      await openBotTerminal(profile, scope)
      notify({ kind: 'success', message: `Opened terminal for ${identity.title}` })
    } catch (error) {
      notifyError(error, 'Failed to open bot terminal')
    } finally {
      setOpeningTerminal(false)
    }
  }

  const handleAutoDescribe = async () => {
    if (describing) {
      return
    }

    setDescribing(true)

    try {
      const res = await autoDescribeBot(profile, scope, true)

      if (res.ok && res.description) {
        setDescription(res.description)
        await saveBotMeta(bot, { description: res.description })
        void refreshFleetRoster({ force: true })
        notify({ kind: 'success', message: 'Updated bot description' })
      } else {
        notifyError(new Error(res.reason || 'Could not auto-describe bot'), 'Could not auto-describe bot')
      }
    } catch (error) {
      notifyError(error, 'Failed to auto-describe bot')
    } finally {
      setDescribing(false)
    }
  }

  return (
    <PopoverContent
      align="start"
      className="hb-bot-popover w-[360px] max-w-[calc(100vw-24px)]"
      data-no-drag=""
      data-slot="hb-bot-customize-popover"
      side="bottom"
      sideOffset={6}
    >
      <div className="hb-bot-popover-head">
        <AgentOrb connectionId={connectionId} profile={profile} size={40} />
        <div className="hb-bot-popover-identity">
          <div className="hb-bot-popover-name">{identity.title}</div>
          <div className="hb-bot-popover-sub">{initialTitle || initialDescription || `@${profile}`}</div>
        </div>
        <Button
          aria-label="Close"
          className="hb-bot-popover-close"
          onClick={onClose}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>

      <div className="hb-bot-popover-tabs" role="tablist">
        <button
          aria-selected={tab === 'profile'}
          className="hb-bot-popover-tab"
          data-active={tab === 'profile' ? 'true' : undefined}
          onClick={() => setTab('profile')}
          role="tab"
          type="button"
        >
          Profile
        </button>
        <button
          aria-selected={tab === 'avatar'}
          className="hb-bot-popover-tab"
          data-active={tab === 'avatar' ? 'true' : undefined}
          onClick={() => setTab('avatar')}
          role="tab"
          type="button"
        >
          <Palette aria-hidden className="size-3.5" />
          <span>Avatar &amp; Accent</span>
        </button>
        <button
          aria-selected={tab === 'brain'}
          className="hb-bot-popover-tab"
          data-active={tab === 'brain' ? 'true' : undefined}
          onClick={() => setTab('brain')}
          role="tab"
          type="button"
        >
          <Brain aria-hidden className="size-3.5" />
          <span>Brain</span>
        </button>
      </div>

      {tab === 'profile' ? (
        <div className="hb-bot-popover-body">
          <form
            className="hb-bot-popover-form"
            onSubmit={event => {
              event.preventDefault()
              if (dirty && !saving) {
                void handleSaveProfile()
              }
            }}
          >
            <label className="hb-bot-popover-field">
              <span className="hb-bot-popover-label">Display Title / Role</span>
              <Input
                onChange={event => setTitle(event.target.value)}
                placeholder="e.g. Team lead, Researcher"
                value={title}
              />
            </label>

            <label className="hb-bot-popover-field">
              <span className="hb-bot-popover-label">Short Description</span>
              <Input
                onChange={event => setDescription(event.target.value)}
                placeholder="What this bot helps with"
                value={description}
              />
            </label>

            {dirty && (
              <div className="hb-bot-popover-save-row">
                <Button disabled={saving} size="sm" type="submit">
                  {saving ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            )}
          </form>

          <div className="hb-bot-popover-actions">
            <button
              className="hb-bot-popover-action"
              onClick={() => void saveBotMeta(bot, { pinned: !isPinned })}
              type="button"
            >
              <Pin aria-hidden className="size-4" />
              <span>{isPinned ? 'Unpin Bot from Top Shelf' : 'Pin Bot to Top Shelf'}</span>
            </button>
            <button className="hb-bot-popover-action" onClick={handleNewThread} type="button">
              <MessageSquarePlus aria-hidden className="size-4" />
              <span>New Thread with {identity.title}</span>
            </button>
            <button className="hb-bot-popover-action" onClick={handleOpenSettings} type="button">
              <Settings aria-hidden className="size-4" />
              <span>Edit Full Profile &amp; Instructions</span>
            </button>
            <button className="hb-bot-popover-action" onClick={handleOpenRoutines} type="button">
              <Clock aria-hidden className="size-4" />
              <span className="flex-1 text-left">Bot Routines</span>
              {activeRoutinesCount !== null && activeRoutinesCount > 0 ? (
                <span
                  className="rounded-full bg-(--ui-bg-secondary) px-1.5 py-0.5 text-[0.6875rem] font-medium tabular-nums text-(--ui-text-secondary)"
                  data-slot="hb-bot-routines-badge"
                >
                  {activeRoutinesCount} active
                </span>
              ) : null}
            </button>
            <button
              className="hb-bot-popover-action"
              disabled={openingTerminal}
              onClick={() => void handleOpenTerminal()}
              type="button"
            >
              {openingTerminal ? (
                <Loader2 aria-hidden className="size-4 animate-spin" />
              ) : (
                <Terminal aria-hidden className="size-4" />
              )}
              <span>Open Terminal</span>
            </button>
            <button
              className="hb-bot-popover-action"
              disabled={describing}
              onClick={() => void handleAutoDescribe()}
              type="button"
            >
              {describing ? (
                <Loader2 aria-hidden className="size-4 animate-spin" />
              ) : (
                <Activity aria-hidden className="size-4" />
              )}
              <span>{describing ? 'Describing…' : 'Auto-Describe'}</span>
            </button>
            <button className="hb-bot-popover-action" onClick={handleExportBot} type="button">
              <Download aria-hidden className="size-4" />
              <span>Export Bot</span>
            </button>
          </div>
        </div>
      ) : tab === 'avatar' ? (
        <div className="hb-bot-popover-picker">
          <WinkfoldAvatarPicker
            color={explicitSavedColor}
            onColor={handleColorChange}
            onShape={handleShapeChange}
            profile={profile}
            shape={meta?.shape || resolvedAvatar.shape}
          />
        </div>
      ) : (
        <HermesBotBrainTab
          connectionId={connectionId}
          onOpenFullSettings={handleOpenSettings}
          profile={profile}
        />
      )}
    </PopoverContent>
  )
}
