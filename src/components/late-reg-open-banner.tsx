'use client'

import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'

/**
 * Hero banner on /browse showing how many tournaments are currently
 * accepting late registration. Auto-refreshes every 60 seconds while the
 * page is open. Hides itself when there are zero matches OR when the
 * lateRegOpen filter is already active (no point nagging the user about
 * a filter they've already turned on).
 */
interface Props {
  active: boolean
  onActivate: () => void
}

export function LateRegOpenBanner({ active, onActivate }: Props) {
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/tournaments/late-reg-count', { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled) setCount(typeof data.count === 'number' ? data.count : 0)
      } catch {
        // Silent — the banner is a courtesy, not critical.
      }
    }
    load()
    const interval = setInterval(load, 60_000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [])

  if (active || count == null || count === 0) return null

  return (
    <button
      type="button"
      onClick={onActivate}
      className="w-full flex items-center gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-left text-sm transition-colors hover:bg-emerald-500/15 mb-4"
    >
      <span className="relative flex size-2.5 shrink-0">
        <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
        <span className="relative inline-flex rounded-full size-2.5 bg-emerald-500" />
      </span>
      <span className="flex-1 font-medium">
        <span className="text-emerald-700 dark:text-emerald-400">{count}</span> tournament
        {count === 1 ? '' : 's'} accepting late registration right now
      </span>
      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
        View
        <ArrowRight className="size-3.5" />
      </span>
    </button>
  )
}
