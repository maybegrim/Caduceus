'use client'

import type { ToolCallMessagePartProps } from '@assistant-ui/react'

import { ToolFallback } from '@/components/assistant-ui/tool/fallback'
import { useI18n } from '@/i18n'
import { CheckCircle2 } from '@/lib/icons'
import { cn } from '@/lib/utils'

import { ClarifyShell } from './core/shell'
import { readClarifyResult } from './parse'

/** Settled batch card: every question with its locked (or absent) answer. */
export function ClarifyToolSettled(props: ToolCallMessagePartProps) {
  const { t } = useI18n()
  const copy = t.assistant.clarify
  const { outcome, responses } = readClarifyResult(props.result)
  // Skip (the card's or the composer's) and a stopped turn both end the batch
  // as `cancelled`: the user chose not to answer, so it reads as skipped.
  const cancelled = outcome === 'cancelled'

  if (responses.length === 0) {
    return <ToolFallback {...props} />
  }

  return (
    <ClarifyShell
      className="my-1.5 grid gap-2 rounded-lg border border-black/[0.08] bg-white px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-[#141418]"
      data-clarify-settled=""
    >
      {responses.map((row, index) => {
        const answer = Array.isArray(row.answer) ? row.answer.join(', ') : (row.answer ?? '')
        const blank = !answer.trim()

        return (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" key={`${index}-${row.question ?? ''}`}>
            {row.question ? (
              <span className="min-w-0 flex-1 whitespace-pre-wrap text-[0.8125rem] font-medium leading-snug text-(--ui-text-secondary)">
                {row.question}
              </span>
            ) : null}
            <p
              className={cn(
                'inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-[0.75rem] leading-snug',
                blank
                  ? 'bg-black/[0.04] italic text-(--ui-text-tertiary) dark:bg-white/[0.05]'
                  : 'bg-black/[0.05] font-medium text-(--ui-text-primary) dark:bg-white/[0.08]'
              )}
              data-clarify-answer=""
            >
              {!blank ? <CheckCircle2 aria-hidden className="size-3.5 shrink-0 text-ds-success" /> : null}
              <span className="whitespace-pre-wrap wrap-anywhere">
                {blank ? (row.unanswered && !cancelled ? copy.noAnswer : copy.skipped) : answer}
              </span>
            </p>
          </div>
        )
      })}
    </ClarifyShell>
  )
}
