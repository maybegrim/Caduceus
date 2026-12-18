import { useCallback, useEffect, useMemo, useState } from 'react'

import { getProfileSoul, updateProfileSoul } from '@/api/profiles'
import { getSkills, setSkillEnabled } from '@/api/skills'
import { getMemoryStatus } from '@/api/system'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Cpu, FileText, Settings, Wrench } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { notify, notifyError } from '@/store/notifications'
import type { MemoryStatusResponse, SkillInfo } from '@/types/hermes'

export interface HermesBotBrainTabProps {
  connectionId: null | string
  onOpenFullSettings: () => void
  profile: string
}

type BrainSection = 'memory' | 'skills' | 'soul'

export function HermesBotBrainTab({ connectionId, onOpenFullSettings, profile }: HermesBotBrainTabProps) {
  const scope = useMemo(
    () => (connectionId ? { connectionId, profile } : { profile }),
    [connectionId, profile]
  )

  const [section, setSection] = useState<BrainSection>('soul')

  const [soulLoading, setSoulLoading] = useState(true)
  const [soulError, setSoulError] = useState<null | string>(null)
  const [savedSoul, setSavedSoul] = useState('')
  const [soulDraft, setSoulDraft] = useState('')
  const [soulSaving, setSoulSaving] = useState(false)

  const [skillsLoading, setSkillsLoading] = useState(false)
  const [skillsLoaded, setSkillsLoaded] = useState(false)
  const [skillsError, setSkillsError] = useState<null | string>(null)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [skillFilter, setSkillFilter] = useState('')
  const [togglingSkill, setTogglingSkill] = useState<null | string>(null)

  const [memoryLoading, setMemoryLoading] = useState(false)
  const [memoryLoaded, setMemoryLoaded] = useState(false)
  const [memoryError, setMemoryError] = useState<null | string>(null)
  const [memoryStatus, setMemoryStatus] = useState<MemoryStatusResponse | null>(null)

  const loadSoul = useCallback(async () => {
    setSoulLoading(true)
    setSoulError(null)

    try {
      const res = await getProfileSoul(profile, scope)
      const text = typeof res?.content === 'string' ? res.content : ''
      setSavedSoul(text)
      setSoulDraft(text)
    } catch (error) {
      setSoulError(error instanceof Error ? error.message : 'Failed to load SOUL.md')
    } finally {
      setSoulLoading(false)
    }
  }, [profile, scope])

  const loadSkills = useCallback(async () => {
    setSkillsLoading(true)
    setSkillsError(null)

    try {
      const rows = await getSkills(scope)
      setSkills(Array.isArray(rows) ? rows : [])
      setSkillsLoaded(true)
    } catch (error) {
      setSkillsError(error instanceof Error ? error.message : 'Failed to load skills')
    } finally {
      setSkillsLoading(false)
    }
  }, [scope])

  const loadMemory = useCallback(async () => {
    setMemoryLoading(true)
    setMemoryError(null)

    try {
      const status = await getMemoryStatus(scope)
      setMemoryStatus(status ?? null)
      setMemoryLoaded(true)
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : 'Failed to load memory status')
    } finally {
      setMemoryLoading(false)
    }
  }, [scope])

  useEffect(() => {
    setSkillsLoaded(false)
    setMemoryLoaded(false)
    setSkillFilter('')
    void loadSoul()
  }, [loadSoul])

  useEffect(() => {
    if (section === 'skills' && !skillsLoaded && !skillsLoading) {
      void loadSkills()
    } else if (section === 'memory' && !memoryLoaded && !memoryLoading) {
      void loadMemory()
    }
  }, [loadMemory, loadSkills, memoryLoaded, memoryLoading, section, skillsLoaded, skillsLoading])

  const soulDirty = soulDraft !== savedSoul

  const handleSaveSoul = async () => {
    if (soulSaving || !soulDirty) {
      return
    }

    setSoulSaving(true)

    try {
      await updateProfileSoul(profile, soulDraft, scope)
      setSavedSoul(soulDraft)
      notify({ kind: 'success', message: 'Saved SOUL.md' })
    } catch (error) {
      notifyError(error, 'Failed to save SOUL.md')
    } finally {
      setSoulSaving(false)
    }
  }

  const handleToggleSkill = async (skill: SkillInfo, nextEnabled: boolean) => {
    setTogglingSkill(skill.name)
    setSkills(prev => prev.map(item => (item.name === skill.name ? { ...item, enabled: nextEnabled } : item)))

    try {
      await setSkillEnabled(skill.name, nextEnabled, scope)
    } catch (error) {
      setSkills(prev => prev.map(item => (item.name === skill.name ? { ...item, enabled: skill.enabled } : item)))
      notifyError(error, `Failed to update ${skill.name}`)
    } finally {
      setTogglingSkill(null)
    }
  }

  const filteredSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase()

    if (!q) {
      return skills
    }

    return skills.filter(
      item =>
        item.name.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
    )
  }, [skillFilter, skills])

  const enabledSkillCount = useMemo(() => skills.filter(item => item.enabled).length, [skills])

  return (
    <div className="flex flex-col gap-2.5 p-3" data-slot="hb-bot-brain-tab">
      <div
        aria-label="Brain sections"
        className="grid grid-cols-3 gap-1 rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) p-0.5"
        role="tablist"
      >
        {(
          [
            { icon: FileText, id: 'soul', label: 'SOUL' },
            { icon: Wrench, id: 'skills', label: 'Skills' },
            { icon: Cpu, id: 'memory', label: 'Memory' }
          ] as const
        ).map(item => {
          const Icon = item.icon
          const active = section === item.id

          return (
            <button
              aria-selected={active}
              className={cn(
                'inline-flex h-7 items-center justify-center gap-1 rounded text-xs font-medium transition-colors',
                active
                  ? 'bg-(--ui-bg-primary) text-(--ui-text-primary) shadow-xs'
                  : 'text-(--ui-text-tertiary) hover:text-(--ui-text-primary)'
              )}
              key={item.id}
              onClick={() => setSection(item.id)}
              role="tab"
              type="button"
            >
              <Icon aria-hidden className="size-3" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>

      {section === 'soul' && (
        <div className="flex flex-col gap-2" data-slot="hb-brain-soul">
          {soulLoading ? (
            <div className="py-6 text-center text-xs text-(--ui-text-tertiary)">Loading SOUL.md…</div>
          ) : soulError ? (
            <div className="flex flex-col items-center gap-2 py-5 text-center">
              <div className="text-xs text-destructive">{soulError}</div>
              <Button onClick={() => void loadSoul()} size="sm" type="button" variant="secondary">
                Retry
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.6875rem] font-medium text-(--ui-text-tertiary)">
                  SOUL.md ({profile})
                </span>
                {soulDirty ? (
                  <span className="text-[0.6875rem] font-medium text-(--ui-accent)" data-slot="hb-soul-dirty">
                    Unsaved changes
                  </span>
                ) : null}
              </div>
              <Textarea
                aria-label="SOUL.md editor"
                className="max-h-[210px] min-h-[150px] resize-none font-mono text-xs leading-relaxed"
                onChange={event => setSoulDraft(event.target.value)}
                placeholder="Define this bot's persona, tone, and operating instructions…"
                value={soulDraft}
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  disabled={!soulDirty || soulSaving}
                  onClick={() => void handleSaveSoul()}
                  size="sm"
                  type="button"
                >
                  {soulSaving ? 'Saving…' : 'Save SOUL.md'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {section === 'skills' && (
        <div className="flex flex-col gap-2" data-slot="hb-brain-skills">
          <div className="flex items-center gap-2">
            <Input
              aria-label="Filter skills"
              className="h-7 flex-1 text-xs"
              onChange={event => setSkillFilter(event.target.value)}
              placeholder="Filter skills…"
              value={skillFilter}
            />
            {skillsLoaded ? (
              <span className="shrink-0 text-[0.6875rem] tabular-nums text-(--ui-text-tertiary)">
                {enabledSkillCount}/{skills.length}
              </span>
            ) : null}
          </div>

          {skillsLoading ? (
            <div className="py-6 text-center text-xs text-(--ui-text-tertiary)">Loading skills…</div>
          ) : skillsError ? (
            <div className="flex flex-col items-center gap-2 py-5 text-center">
              <div className="text-xs text-destructive">{skillsError}</div>
              <Button onClick={() => void loadSkills()} size="sm" type="button" variant="secondary">
                Retry
              </Button>
            </div>
          ) : filteredSkills.length === 0 ? (
            <div className="py-6 text-center text-xs text-(--ui-text-tertiary)">
              {skills.length === 0 ? 'No skills installed for this bot yet.' : 'No skills match your filter.'}
            </div>
          ) : (
            <div className="flex max-h-[210px] flex-col gap-1 overflow-y-auto pr-0.5">
              {filteredSkills.map(skill => (
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) px-2.5 py-1.5"
                  key={skill.name}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-(--ui-text-primary)">{skill.name}</div>
                    {skill.description ? (
                      <div className="truncate text-[0.6875rem] text-(--ui-text-tertiary)">{skill.description}</div>
                    ) : null}
                  </div>
                  <Switch
                    aria-label={`Toggle ${skill.name}`}
                    checked={skill.enabled}
                    disabled={togglingSkill === skill.name}
                    onCheckedChange={checked => void handleToggleSkill(skill, checked)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'memory' && (
        <div className="flex flex-col gap-2.5" data-slot="hb-brain-memory">
          {memoryLoading ? (
            <div className="py-6 text-center text-xs text-(--ui-text-tertiary)">Loading memory…</div>
          ) : memoryError ? (
            <div className="flex flex-col items-center gap-2 py-5 text-center">
              <div className="text-xs text-destructive">{memoryError}</div>
              <Button onClick={() => void loadMemory()} size="sm" type="button" variant="secondary">
                Retry
              </Button>
            </div>
          ) : !memoryStatus ? (
            <div className="py-5 text-center text-xs text-(--ui-text-tertiary)">No memory data available.</div>
          ) : (
            <div className="flex max-h-[210px] flex-col gap-2 overflow-y-auto">
              <div className="rounded-md border border-(--ui-stroke-secondary) bg-(--ui-bg-secondary) p-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-(--ui-text-tertiary)">Active backend</span>
                  <span className="font-medium text-(--ui-text-primary)">
                    {memoryStatus.active || 'Built-in memory'}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div className="rounded border border-(--ui-stroke-secondary) bg-(--ui-bg-primary) px-2 py-1.5">
                    <div className="text-[0.6875rem] text-(--ui-text-tertiary)">MEMORY.md</div>
                    <div className="text-xs font-semibold tabular-nums text-(--ui-text-primary)">
                      {memoryStatus.builtin_files?.memory ?? 0} chars
                    </div>
                  </div>
                  <div className="rounded border border-(--ui-stroke-secondary) bg-(--ui-bg-primary) px-2 py-1.5">
                    <div className="text-[0.6875rem] text-(--ui-text-tertiary)">USER.md</div>
                    <div className="text-xs font-semibold tabular-nums text-(--ui-text-primary)">
                      {memoryStatus.builtin_files?.user ?? 0} chars
                    </div>
                  </div>
                </div>
              </div>

              {Array.isArray(memoryStatus.providers) && memoryStatus.providers.length > 0 ? (
                <div className="flex flex-col gap-1">
                  {memoryStatus.providers.slice(0, 4).map(provider => (
                    <div
                      className="flex items-center justify-between gap-2 rounded-md border border-(--ui-stroke-secondary) px-2.5 py-1.5 text-xs"
                      key={provider.name}
                    >
                      <span className="truncate font-medium text-(--ui-text-primary)">{provider.name}</span>
                      <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">
                        {provider.configured ? 'Configured' : provider.available ? 'Available' : 'Unavailable'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}

          <Button
            className="w-full justify-center gap-1.5 text-xs"
            onClick={onOpenFullSettings}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Settings aria-hidden className="size-3.5" />
            <span>Open full agent settings</span>
          </Button>
        </div>
      )}
    </div>
  )
}
