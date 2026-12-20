import { useEffect, useState } from 'react'

import { getModelsAnalytics, type ModelAnalyticsRow } from '@/api/caduceus-backend-ops'
import type { ProfileScope } from '@/api/client'

interface ModelsBreakdownProps {
  period: number
  refreshToken?: number
  scope?: ProfileScope
}

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0'
  }

  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }

  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`
  }

  return String(Math.round(value))
}

function formatUsdCost(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '—'
  }

  if (value < 0.01) {
    return `$${value.toFixed(4)}`
  }

  return `$${value.toFixed(2)}`
}

export function UsageModelsBreakdown({ period, refreshToken = 0, scope }: ModelsBreakdownProps) {
  const [models, setModels] = useState<ModelAnalyticsRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const connectionKey = typeof scope === 'object' && scope ? (scope.connectionId ?? '') : ''
  const profileKey = typeof scope === 'string' ? scope : (scope?.profile ?? '')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    const resolvedScope: ProfileScope | undefined =
      connectionKey || profileKey
        ? {
            ...(connectionKey ? { connectionId: connectionKey } : {}),
            ...(profileKey ? { profile: profileKey } : {})
          }
        : undefined

    void getModelsAnalytics(period, resolvedScope)
      .then(result => {
        if (!cancelled) {
          setModels(Array.isArray(result.models) ? result.models : [])
          setLoading(false)
        }
      })
      .catch(cause => {
        if (!cancelled) {
          setModels([])
          setError(cause instanceof Error ? cause.message : String(cause))
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [connectionKey, period, profileKey, refreshToken])

  if (loading) {
    return (
      <div className="py-4 text-xs text-(--ui-text-tertiary)" data-slot="usage-models-loading">
        Loading model breakdown…
      </div>
    )
  }

  if (error) {
    return (
      <div className="py-3 text-xs text-destructive" data-slot="usage-models-error">
        {error}
      </div>
    )
  }

  if (models.length === 0) {
    return (
      <div className="py-3 text-xs text-(--ui-text-tertiary)" data-slot="usage-models-empty">
        No per-model usage recorded in this period.
      </div>
    )
  }

  return (
    <div className="overflow-x-auto" data-slot="usage-models-table">
      <table className="w-full min-w-[520px] border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-(--portal-stroke-hairline) text-[0.6875rem] uppercase tracking-wider text-(--ui-text-tertiary)">
            <th className="py-2 pr-3 font-medium">Model</th>
            <th className="py-2 pr-3 font-medium">Provider</th>
            <th className="py-2 pr-3 text-right font-medium">Sessions</th>
            <th className="py-2 pr-3 text-right font-medium">Tokens</th>
            <th className="py-2 pr-3 text-right font-medium">Tools</th>
            <th className="py-2 text-right font-medium">Est. Cost</th>
          </tr>
        </thead>
        <tbody>
          {models.map(row => {
            const totalTokens = (row.input_tokens || 0) + (row.output_tokens || 0)
            const cost = row.actual_cost ?? row.estimated_cost

            return (
              <tr
                className="border-b border-(--portal-stroke-hairline) last:border-b-0"
                key={`${row.provider}\0${row.model}`}
              >
                <td className="py-2 pr-3 font-mono text-[0.75rem] text-(--ui-text-primary)">{row.model}</td>
                <td className="py-2 pr-3 text-(--ui-text-secondary)">{row.provider || '—'}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-(--ui-text-secondary)">{row.sessions}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-(--ui-text-primary)">
                  {formatCompactCount(totalTokens)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-(--ui-text-secondary)">
                  {row.tool_calls ?? 0}
                </td>
                <td className="py-2 text-right tabular-nums text-(--ui-text-primary)">{formatUsdCost(cost)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
