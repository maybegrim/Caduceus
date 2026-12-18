'use client'

import { useStore } from '@nanostores/react'
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Codicon } from '@/components/ui/codicon'
import { Loader } from '@/components/ui/loader'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { isSubmitEnter } from '@/lib/ime'
import { cn } from '@/lib/utils'
import {
  bareChoice,
  type ClarifyQuestion,
  type ClarifyRequest,
  clearClarifyRequest,
  finalizeClarify,
  registerClarifyStage,
  skipClarify
} from '@/store/clarify'
import { $gateway } from '@/store/gateway'
import { reconnectAction } from '@/store/gateway-reconnect'
import { notifyError } from '@/store/notifications'

import { ChoiceLabel, letterFor } from './core/choice-row'
import { ClarifyConfirmBar } from './core/confirm-bar'
import { type ClarifyStage, emptyStage } from './core/question-block'
import { CLARIFY_TEXTAREA_CLASS, ClarifyShell } from './core/shell'
import { useClarifyKeys } from './core/use-clarify-keys'
import type { ClarifyArgs } from './parse'
import { handleClarifySubmitShortcut } from './submit-shortcut'
import { UndeliveredNotice } from './undelivered-notice'

type Stage = Record<string, ClarifyStage>

/** The answer a question's staged picks and typed text make, or null when nothing is staged. */
function answerFromStage(question: ClarifyQuestion, stage: Stage[string] = emptyStage): null | string {
  const draft = stage.draft.trim()

  if (question.multiSelect) {
    // The typed text is an additional answer, not a replacement for the staged choices.
    const combined = [...stage.choices.map(bareChoice), ...(draft ? [draft] : [])]

    return combined.length > 0 ? JSON.stringify(combined) : null
  }

  if (stage.choices.length > 0) {
    return bareChoice(stage.choices[0])
  }

  return stage.other && draft ? draft : null
}

/** The composer's answer that leaves nothing open completes the request with what this card staged. */
function useClarifyStage(requestId: string | undefined, questions: ClarifyQuestion[], staged: Stage) {
  const stagedRef = useRef(staged)
  stagedRef.current = staged

  useEffect(() => {
    if (!requestId) {
      return
    }

    return registerClarifyStage(requestId, () =>
      Object.fromEntries(
        questions
          .filter(question => question.qid in stagedRef.current)
          .map(question => [question.qid, answerFromStage(question, stagedRef.current[question.qid])])
      )
    )
  }, [questions, requestId])
}

/** Live batch card: all questions at once, staged locally, ONE confirm.
 * Picks and drafts stay in component state — nothing reaches the server
 * until the user presses the single
 * "Confirm and continue" button, which sends the per-question locks
 * back-to-back and completes the batch. Staged answers stay editable up to
 * that moment. The per-question wire protocol is unchanged (the TUI/CLI
 * still lock incrementally); this card just batches its locks at the end. */
function handleOtherInputKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, submit: () => void) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.currentTarget.blur()
  } else if (isSubmitEnter(event) && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()

    if (event.currentTarget.value.trim()) {
      submit()
    }
  }
}

interface CardQuestionBlockProps {
  cursor: null | number
  disabled: boolean
  onActivate: () => void
  onDismiss?: () => void
  onDraft: (value: string) => void
  onOtherFocus: () => void
  onOtherSubmit: () => void
  onPick: (index: number) => void
  question: ClarifyQuestion
  showDismiss: boolean
  staged: ClarifyStage
}

function CardQuestionBlock({
  cursor,
  disabled,
  onActivate,
  onDismiss,
  onDraft,
  onOtherFocus,
  onOtherSubmit,
  onPick,
  question,
  showDismiss,
  staged
}: CardQuestionBlockProps) {
  const { t } = useI18n()
  const copy = t.assistant.clarify
  const choices = question.choices ?? []
  const otherActive = cursor === choices.length
  const otherSelected = Boolean(staged.draft.trim()) && (question.multiSelect || staged.other)

  return (
    <div
      className="grid gap-3"
      data-clarify-batch-question={question.qid}
      onFocus={onActivate}
      onPointerDown={onActivate}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-1">
          <span className="whitespace-pre-wrap wrap-anywhere text-[0.9375rem] font-semibold leading-snug text-(--ui-text-primary)">
            {question.question}
          </span>
          {choices.length > 0 ? (
            <span
              className="text-xs leading-relaxed text-(--ui-text-tertiary)"
              data-clarify-select-mode={question.multiSelect ? 'multi' : 'single'}
            >
              {question.multiSelect ? copy.multiSelectHint : copy.singleSelectHint}
            </span>
          ) : null}
        </div>
        {showDismiss && onDismiss ? (
          <button
            aria-label="Dismiss"
            className="grid size-6 shrink-0 place-items-center rounded-md text-(--ui-text-tertiary) transition-colors hover:bg-black/[0.05] hover:text-(--ui-text-primary) disabled:pointer-events-none disabled:opacity-40 dark:hover:bg-white/[0.08]"
            disabled={disabled}
            onClick={onDismiss}
            type="button"
          >
            <Codicon name="close" size="0.875rem" />
          </button>
        ) : null}
      </div>

      {choices.length > 0 ? (
        <div className="grid gap-2.5" role="group">
          <div className="divide-y divide-black/[0.06] overflow-hidden rounded-md border border-black/[0.08] bg-black/[0.015] dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-white/[0.02]">
            {choices.map((choice, index) => {
              const active = cursor === index
              const selected = staged.choices.includes(choice)
              const char = letterFor(index)

              return (
                <button
                  aria-current={active || undefined}
                  aria-keyshortcuts={cursor === null ? undefined : `${char} ${index + 1}`}
                  aria-pressed={selected}
                  className={cn(
                    'flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-[0.875rem] transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    'text-(--ui-text-secondary) hover:bg-black/[0.035] hover:text-(--ui-text-primary) dark:hover:bg-white/[0.045]',
                    active && 'bg-black/[0.04] text-(--ui-text-primary) dark:bg-white/[0.06]',
                    selected && 'bg-primary/[0.08] text-(--ui-text-primary) dark:bg-primary/[0.14]'
                  )}
                  data-choice
                  data-highlighted={active || undefined}
                  disabled={disabled}
                  key={`${index}-${choice}`}
                  onClick={() => onPick(index)}
                  type="button"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-6 shrink-0 place-items-center rounded-[0.25rem] border text-[0.75rem] font-medium transition-colors',
                      selected
                        ? 'border-primary bg-primary text-white'
                        : active
                          ? 'border-primary/60 bg-primary/10 text-primary'
                          : 'border-black/10 bg-black/[0.04] text-(--ui-text-tertiary) dark:border-white/10 dark:bg-white/[0.06]'
                    )}
                  >
                    {char}
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere leading-snug">
                    <ChoiceLabel choice={choice} />
                  </span>
                </button>
              )
            })}
          </div>
          <label
            className={cn(
              'flex w-full items-center gap-2.5 rounded-md border px-3 py-2 transition-colors',
              otherSelected
                ? 'border-primary/50 bg-primary/[0.06] dark:bg-primary/[0.1]'
                : otherActive
                  ? 'border-black/20 bg-black/[0.03] dark:border-white/20 dark:bg-white/[0.045]'
                  : 'border-black/[0.08] bg-black/[0.02] hover:border-black/15 dark:border-white/[0.08] dark:bg-white/[0.025] dark:hover:border-white/15'
            )}
            data-clarify-other-row={question.qid}
            data-highlighted={otherActive || undefined}
          >
            <Textarea
              aria-current={otherActive || undefined}
              aria-keyshortcuts={cursor === null ? undefined : `${letterFor(choices.length)} ${choices.length + 1}`}
              className={cn(
                CLARIFY_TEXTAREA_CLASS,
                'w-full border-0 bg-transparent p-0 text-[0.875rem] shadow-none focus-visible:ring-0'
              )}
              disabled={disabled}
              onChange={event => onDraft(event.target.value)}
              onFocus={onOtherFocus}
              onKeyDown={event => handleOtherInputKeyDown(event, onOtherSubmit)}
              placeholder={copy.other}
              rows={1}
              size="sm"
              value={staged.draft}
            />
          </label>
        </div>
      ) : (
        <div className="rounded-md border border-black/[0.08] bg-black/[0.02] px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.025]">
          <Textarea
            className={cn(
              CLARIFY_TEXTAREA_CLASS,
              'w-full border-0 bg-transparent p-0 text-[0.875rem] shadow-none focus-visible:ring-0'
            )}
            disabled={disabled}
            onChange={event => onDraft(event.target.value)}
            onFocus={onOtherFocus}
            placeholder={copy.placeholder}
            rows={1}
            size="sm"
            value={staged.draft}
          />
        </div>
      )}
    </div>
  )
}

export function ClarifyToolPending({
  fromArgs,
  onAnswered,
  request,
  undelivered
}: {
  fromArgs?: ClarifyArgs
  onAnswered: () => void
  request: ClarifyRequest | null
  undelivered: boolean
}) {
  const { t } = useI18n()
  const copy = t.assistant.clarify
  const gateway = useStore($gateway)

  // qids only exist on the gateway request — args are a hydration-race
  // fallback for display, never answerable (no ids to respond with).
  const liveQuestions = request?.questions ?? []
  const ready = Boolean(request?.requestId) && liveQuestions.length > 0

  // Preview items from the tool args: same question text/choices, synthetic
  // qids, shown disabled until the live request lands (or indefinitely when
  // the caller has no gateway request at all — e.g. an external tool call —
  // so the user sees the question instead of an endless spinner). ONE form
  // renders both states: every control is disabled while !ready, so nothing
  // is ever staged under a synthetic qid and the swap to live qids is clean.
  const previewQuestions: ClarifyQuestion[] = useMemo(
    () =>
      (fromArgs?.questions ?? []).map((entry, index) => ({
        choices: entry.choices ?? null,
        multiSelect: entry.multiSelect ?? false,
        qid: `args-${index}`,
        question: entry.question
      })),
    [fromArgs]
  )

  const questions = ready ? liveQuestions : previewQuestions

  const [staged, setStaged] = useState<Stage>({})
  const [submitting, setSubmitting] = useState(false)

  // Locked answers (a reconnect replay, or text typed in the composer) stage
  // their questions. A newly locked answer replaces what the card staged, so
  // Confirm never re-sends an older pick; an answer seen before is left alone,
  // so a later edit on the card stands.
  const [seenLocks, setSeenLocks] = useState<Record<string, null | string>>({})

  // A canonical gateway answers a batch one card at a time through the SAME
  // mounted tool row: a new live request is a new card, so the previous card's
  // submit latch, staged picks and seen locks must not carry over (that left
  // question 2 disabled behind question 1's spinner).
  const [cardRequestId, setCardRequestId] = useState(request?.requestId)

  if (request?.requestId !== cardRequestId) {
    setCardRequestId(request?.requestId)

    if (request?.requestId) {
      setSubmitting(false)
      setStaged({})
      setSeenLocks({})
    }
  }

  useEffect(() => {
    const lockedAnswers = request?.lockedAnswers

    if (!lockedAnswers) {
      return
    }

    setSeenLocks(lockedAnswers)

    setStaged(current => {
      const next = { ...current }

      for (const question of questions) {
        const answer = lockedAnswers[question.qid]

        if (answer === undefined || answer === null || seenLocks[question.qid] === answer) {
          continue
        }

        const options = question.choices ?? []
        let replayedAnswers = [answer]

        if (question.multiSelect) {
          try {
            const parsed = JSON.parse(answer)

            if (Array.isArray(parsed) && parsed.every(value => typeof value === 'string')) {
              replayedAnswers = parsed
            }
          } catch {
            // Older/non-JSON replies remain a one-value replay below.
          }
        }

        const matchedChoices = options.filter(choice => replayedAnswers.includes(bareChoice(choice)))
        // Words that name no choice (typed in the composer) go to the free-text field as words, not JSON.
        const draft = replayedAnswers.filter(value => !options.some(choice => bareChoice(choice) === value)).join(', ')
        next[question.qid] = { choices: matchedChoices, draft, other: Boolean(draft) }
      }

      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the replay map only
  }, [request?.lockedAnswers])

  const stageFor = (qid: string) => staged[qid] ?? emptyStage

  const stagedAnswer = useCallback(
    (question: ClarifyQuestion) => answerFromStage(question, staged[question.qid]),
    [staged]
  )

  const answeredCount = questions.filter(q => stagedAnswer(q) !== null).length
  const canConfirm = answeredCount > 0

  const confirmAll = useCallback(async () => {
    if (!request || !gateway) {
      notifyError(
        new Error(request ? copy.gatewayDisconnected : copy.notReady),
        copy.sendFailed,
        request ? { action: reconnectAction() } : {}
      )

      return
    }

    setSubmitting(true)

    try {
      await finalizeClarify(
        gateway,
        request,
        Object.fromEntries(questions.map(question => [question.qid, stagedAnswer(question)]))
      )

      triggerHaptic('submit')
      onAnswered()
      // tool.complete lands next → ClarifyToolSettled.
      clearClarifyRequest(request.requestId, request.sessionId)
    } catch (error) {
      notifyError(error, copy.sendFailed)
      setSubmitting(false)
    }
  }, [copy, gateway, onAnswered, questions, request, stagedAnswer])

  const toggleChoice = useCallback((question: ClarifyQuestion, choice: string) => {
    setStaged(current => {
      const stage = current[question.qid] ?? emptyStage

      const next = question.multiSelect
        ? stage.choices.includes(choice)
          ? stage.choices.filter(value => value !== choice)
          : [...stage.choices, choice]
        : [choice]

      // Multi-select keeps the typed text alongside the toggled choices; a
      // single-select pick replaces Other as the answer but keeps its text.
      return { ...current, [question.qid]: { ...stage, choices: next, other: Boolean(question.multiSelect) } }
    })
  }, [])

  const draftFor = useCallback((question: ClarifyQuestion, value: string) => {
    setStaged(current => {
      const stage = current[question.qid] ?? emptyStage

      // Multi-select keeps the staged choices while the free-text field is
      // edited; single-select stays mutually exclusive.
      return {
        ...current,
        [question.qid]: { choices: question.multiSelect ? stage.choices : [], draft: value, other: true }
      }
    })
  }, [])

  const cancelAll = useCallback(async () => {
    if (!request) {
      return
    }

    onAnswered()
    // A response with no `answers` is the cancel-all (the plain Esc path).
    skipClarify(request)
  }, [onAnswered, request])

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()

      if (ready && canConfirm) {
        void confirmAll()
      }
    },
    [canConfirm, confirmAll, ready]
  )

  // Moving the cursor un-picks a single-select; the typed Other text is kept, never wiped.
  const clearStage = useCallback((question: ClarifyQuestion) => {
    setStaged(current => ({
      ...current,
      [question.qid]: { ...(current[question.qid] ?? emptyStage), choices: [], other: false }
    }))
  }, [])

  // Choosing a single-select's Other field (focus, its letter, Enter on its row) makes the
  // typed text the answer again and drops the earlier pick, as on a choice row.
  const chooseOther = useCallback((question: ClarifyQuestion) => {
    if (question.multiSelect) {
      return
    }

    setStaged(current => ({
      ...current,
      [question.qid]: { ...(current[question.qid] ?? emptyStage), choices: [], other: true }
    }))
  }, [])

  const isStaged = useCallback((question: ClarifyQuestion) => stagedAnswer(question) !== null, [stagedAnswer])

  const formRef = useRef<HTMLFormElement | null>(null)

  useClarifyStage(ready ? request?.requestId : undefined, questions, staged)

  const keys = useClarifyKeys({
    enabled: ready && !submitting,
    formRef,
    isStaged,
    onClear: clearStage,
    onConfirm: () => void confirmAll(),
    onToggle: toggleChoice,
    questions
  })

  const disabled = submitting || !ready

  if (questions.length === 0) {
    return (
      <ClarifyShell aria-label={copy.loadingQuestion} className="my-1.5 grid min-h-12 place-items-center" role="status">
        <Loader aria-hidden="true" className="size-6 text-(--ui-text-tertiary)" role="presentation" type="rose-curve" />
      </ClarifyShell>
    )
  }

  return (
    <form
      aria-busy={ready || undelivered ? undefined : 'true'}
      className="my-1.5 grid gap-4"
      data-clarify-batch={questions.length}
      data-clarify-batch-preview={ready ? undefined : ''}
      data-clarify-choices={ready ? questions[keys.activeQuestion]?.choices?.length || undefined : undefined}
      onKeyDownCapture={handleClarifySubmitShortcut}
      onSubmit={handleSubmit}
      ref={formRef}
    >
      {ready || undelivered ? null : (
        <span className="sr-only" role="status">
          {copy.loadingQuestion}
        </span>
      )}
      <ClarifyShell className="grid gap-4 rounded-lg border border-black/[0.08] bg-white p-4 dark:border-white/[0.08] dark:bg-[#141418]">
        {questions.length > 1 ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.6875rem] font-medium leading-4 text-(--ui-text-tertiary)">
              {copy.questionProgress(answeredCount, questions.length)}
            </span>
            {!undelivered && request ? (
              <button
                aria-label="Dismiss"
                className="grid size-6 shrink-0 place-items-center rounded-md text-(--ui-text-tertiary) transition-colors hover:bg-black/[0.05] hover:text-(--ui-text-primary) disabled:pointer-events-none disabled:opacity-40 dark:hover:bg-white/[0.08]"
                disabled={disabled}
                onClick={() => void cancelAll()}
                type="button"
              >
                <Codicon name="close" size="0.875rem" />
              </button>
            ) : null}
          </div>
        ) : null}
        {undelivered ? <UndeliveredNotice /> : null}
        {questions.map((question, index) => (
          <CardQuestionBlock
            cursor={ready && keys.activeQuestion === index ? keys.cursorRow : null}
            disabled={disabled}
            key={question.qid}
            onActivate={() => keys.focusQuestion(index)}
            onDismiss={!undelivered && request ? () => void cancelAll() : undefined}
            onDraft={value => draftFor(question, value)}
            onOtherFocus={() => {
              keys.onOtherFocus(index)
              chooseOther(question)
            }}
            onOtherSubmit={() => keys.submitOther(index)}
            onPick={choiceIndex => keys.pick(index, choiceIndex)}
            question={question}
            showDismiss={questions.length === 1 && index === 0}
            staged={stageFor(question.qid)}
          />
        ))}
        {undelivered ? null : (
          <div className="pt-0.5">
            <ClarifyConfirmBar
              canConfirm={canConfirm}
              disabled={disabled}
              onSkip={() => void cancelAll()}
              submitting={submitting}
            />
          </div>
        )}
      </ClarifyShell>
    </form>
  )
}
