'use client'

import Link from 'next/link'
import { useUser } from '@/hooks/use-user'
import { useSchedule } from '@/hooks/use-schedule'
import { useResults } from '@/hooks/use-results'
import { usePreferences } from '@/hooks/use-preferences'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AdUnit } from '@/components/ad-unit'
import { ClosingSoonWidget } from '@/components/closing-soon-widget'
import { FeaturedSeriesGrid } from '@/components/featured-series-grid'
import {
  Calendar,
  Plane,
  DollarSign,
  TrendingUp,
  Search,
  MessageSquare,
  MapPin,
  ArrowRight,
  Settings,
  Trophy,
} from 'lucide-react'
import { formatDate, formatTime, formatBuyIn, getSeriesColor } from '@/lib/utils'

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/** Returns today's date in Pacific Time as YYYY-MM-DD */
function getTodayStr(): string {
  const now = new Date()
  const pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }))
  return pt.toISOString().split('T')[0]
}

/** Days from today (PT) to the target date string (YYYY-MM-DD). Negative = past. */
function getDaysUntil(dateStr: string): number {
  const today = new Date(getTodayStr() + 'T12:00:00')
  const target = new Date(dateStr + 'T12:00:00')
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
}

/** Which day of the trip it is (1-indexed). */
function getDayOfTrip(startStr: string): number {
  return getDaysUntil(startStr) * -1 + 1
}

/** Total trip length in days (inclusive of start and end). */
function getTripLength(startStr: string, endStr: string): number {
  const start = new Date(startStr + 'T12:00:00')
  const end = new Date(endStr + 'T12:00:00')
  return Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function DashboardSkeleton() {
  return (
    <div className="p-4 md:p-6 space-y-6">
      {/* Header */}
      <div>
        <div className="h-8 w-40 rounded bg-muted animate-pulse" />
        <div className="h-4 w-56 rounded bg-muted animate-pulse mt-2" />
      </div>

      {/* Trip status card */}
      <div className="h-28 rounded-xl bg-muted animate-pulse" />

      {/* Today's schedule */}
      <div className="h-48 rounded-xl bg-muted animate-pulse" />

      {/* Stats row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-muted animate-pulse" />
        ))}
      </div>

      {/* Week schedule */}
      <div className="h-48 rounded-xl bg-muted animate-pulse" />

      {/* Quick actions */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-20 rounded-xl bg-muted animate-pulse" />
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function DashboardAuthenticated() {
  const { loading: userLoading } = useUser()
  const { entries, loading: scheduleLoading } = useSchedule()
  const { results, loading: resultsLoading } = useResults()
  const { preferences, loading: prefsLoading } = usePreferences()

  const isLoading = userLoading || scheduleLoading || resultsLoading || prefsLoading

  if (isLoading) {
    return <DashboardSkeleton />
  }

  const today = getTodayStr()
  const tripStart = preferences?.trip_start ?? null
  const tripEnd = preferences?.trip_end ?? null
  const tripBudget = preferences?.trip_budget ?? null

  // ---- Schedule filtering ----
  const todayEntries = entries.filter((e) => e.tournament?.date === today)

  const weekEnd = (() => {
    const d = new Date(today + 'T12:00:00')
    d.setDate(d.getDate() + 7)
    return d.toISOString().split('T')[0]
  })()

  const weekEntries = entries
    .filter((e) => {
      const date = e.tournament?.date
      return date && date >= today && date <= weekEnd
    })
    .sort((a, b) => {
      const dateA = a.tournament?.date ?? ''
      const dateB = b.tournament?.date ?? ''
      if (dateA !== dateB) return dateA.localeCompare(dateB)
      const timeA = a.tournament?.start_time ?? ''
      const timeB = b.tournament?.start_time ?? ''
      return timeA.localeCompare(timeB)
    })

  // ---- Stats ----
  const totalBuyIns = entries.reduce((sum, e) => sum + (e.tournament?.buy_in ?? 0), 0)
  const budgetRemaining = tripBudget != null ? tripBudget - totalBuyIns : null
  const budgetUsedPercent = tripBudget && tripBudget > 0
    ? Math.min(Math.max((totalBuyIns / tripBudget) * 100, 0), 100)
    : 0

  // Net P&L: only from entries that have a result
  const resultByEntryId = new Map(results.map((r) => [r.schedule_entry_id, r]))
  let totalCashOut = 0
  let playedBuyIns = 0
  for (const entry of entries) {
    const result = resultByEntryId.get(entry.id)
    if (result) {
      totalCashOut += result.result_amount
      playedBuyIns += entry.tournament?.buy_in ?? 0
    }
  }
  const hasResults = results.length > 0
  const netPnL = totalCashOut - playedBuyIns

  // ---- Trip state ----
  type TripState = 'none' | 'upcoming' | 'in_progress' | 'completed'
  let tripState: TripState = 'none'
  if (tripStart && tripEnd) {
    const daysUntilStart = getDaysUntil(tripStart)
    const daysUntilEnd = getDaysUntil(tripEnd)
    if (daysUntilEnd < 0) {
      tripState = 'completed'
    } else if (daysUntilStart <= 0) {
      tripState = 'in_progress'
    } else {
      tripState = 'upcoming'
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-7 px-4 py-7 sm:px-6 lg:space-y-8 lg:px-10 lg:py-9">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">Your Vegas planner</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Dashboard</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Your trip, tournament schedule, and bankroll in one place.
          </p>
        </div>
        <Link
          href="/browse"
          className="inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-colors hover:bg-foreground/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:self-auto"
        >
          <Search className="size-4" />
          Browse tournaments
        </Link>
      </div>

      <TripStatusCard
        tripState={tripState}
        tripStart={tripStart}
        tripEnd={tripEnd}
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="relative gap-0 overflow-hidden border-0 bg-gradient-to-br from-[#c94d3b] via-[#c7446d] to-[#b93476] p-0 text-white shadow-lg shadow-rose-200/50 dark:shadow-none">
          <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-12 size-40 rounded-full border-[24px] border-white/10" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 right-20 size-36 rounded-full bg-white/10" />
          <CardContent className="relative flex h-full flex-col p-6">
            <div className="flex items-center gap-2 text-sm font-medium text-white/85">
              <DollarSign className="size-4" />
              Budget remaining
            </div>
            <div className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
              {budgetRemaining != null ? formatBuyIn(budgetRemaining) : '--'}
            </div>
            <div className="mt-auto pt-6">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs text-white/85">
                <span>{tripBudget != null ? `${formatBuyIn(totalBuyIns)} planned` : 'Set a trip budget'}</span>
                {tripBudget != null ? <span>{formatBuyIn(tripBudget)} total</span> : (
                  <Link href="/settings" className="font-semibold underline underline-offset-2">Settings</Link>
                )}
              </div>
              <div
                role="progressbar"
                aria-label="Trip budget planned"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={budgetUsedPercent}
                className="h-2 overflow-hidden rounded-full bg-white/30"
              >
                <div className="h-full rounded-full bg-white transition-[width]" style={{ width: `${budgetUsedPercent}%` }} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="gap-0 border-border/70 bg-card py-0 shadow-sm">
          <CardContent className="flex h-full flex-col justify-between p-6">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span className="flex size-9 items-center justify-center rounded-xl bg-rose-100 text-primary dark:bg-rose-950/60">
                <Calendar className="size-4" />
              </span>
              Tournaments scheduled
            </div>
            <div className="mt-5 text-3xl font-bold tracking-tight">{entries.length}</div>
            <p className="mt-1 text-sm text-muted-foreground">
              {todayEntries.length} {todayEntries.length === 1 ? 'event' : 'events'} today
            </p>
          </CardContent>
        </Card>

        <Card className="gap-0 border-border/70 bg-card py-0 shadow-sm">
          <CardContent className="flex h-full flex-col justify-between p-6">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span className="flex size-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                <TrendingUp className="size-4" />
              </span>
              Net P&amp;L
            </div>
            <div
              className={`mt-5 text-3xl font-bold tracking-tight ${
                hasResults
                  ? netPnL >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                  : ''
              }`}
            >
              {hasResults ? `${netPnL >= 0 ? '+' : ''}${formatBuyIn(netPnL)}` : '--'}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {hasResults ? `${results.length} ${results.length === 1 ? 'result logged' : 'results logged'}` : 'Log a result to track your return'}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <TodayScheduleCard entries={todayEntries} />
        <WeekScheduleCard entries={weekEntries} today={today} />
      </div>

      <ClosingSoonWidget />
      <AdUnit slot="8176455870" size="banner" channel="dashboard" />
      <FeaturedSeriesGrid />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          href="/browse"
          className="group flex min-h-20 items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
            <Search className="size-5 text-muted-foreground" />
          </div>
          <div>
            <div className="text-sm font-semibold">Browse</div>
            <div className="text-xs text-muted-foreground">Find tournaments</div>
          </div>
          <ArrowRight className="size-4 ml-auto text-muted-foreground group-hover:text-foreground transition-colors" />
        </Link>

        <Link
          href="/pools"
          className="group flex min-h-20 items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
            <Trophy className="size-5 text-muted-foreground" />
          </div>
          <div>
            <div className="text-sm font-semibold">My Pools</div>
            <div className="text-xs text-muted-foreground">Last-longer pools</div>
          </div>
          <ArrowRight className="size-4 ml-auto text-muted-foreground group-hover:text-foreground transition-colors" />
        </Link>

        <Link
          href="/chat"
          className="group flex min-h-20 items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-primary/10 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/20">
            <MessageSquare className="size-5 text-primary" />
          </div>
          <div>
            <div className="text-sm font-semibold">AI Advisor</div>
            <div className="text-xs text-muted-foreground">Plan your grind</div>
          </div>
          <ArrowRight className="size-4 ml-auto text-muted-foreground group-hover:text-foreground transition-colors" />
        </Link>

        <Link
          href="/trip"
          className="group flex min-h-20 items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
            <MapPin className="size-5 text-muted-foreground" />
          </div>
          <div>
            <div className="text-sm font-semibold">Trip Planner</div>
            <div className="text-xs text-muted-foreground">Manage your trip</div>
          </div>
          <ArrowRight className="size-4 ml-auto text-muted-foreground group-hover:text-foreground transition-colors" />
        </Link>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Trip Status Card
// ---------------------------------------------------------------------------

function TripStatusCard({
  tripState,
  tripStart,
  tripEnd,
}: {
  tripState: 'none' | 'upcoming' | 'in_progress' | 'completed'
  tripStart: string | null
  tripEnd: string | null
}) {
  if (tripState === 'none') {
    return (
      <Card className="gap-0 rounded-3xl border-dashed border-border/80 bg-card p-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-primary dark:bg-rose-950/60">
              <Plane className="size-6 text-primary" />
            </div>
            <div className="flex-1">
              <h2 className="text-lg font-semibold">Set Up Your Trip</h2>
              <p className="text-sm text-muted-foreground">
                Configure your trip dates and budget to get started.
              </p>
            </div>
            <Link
              href="/settings"
              className="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-border px-4 text-sm font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:self-auto"
            >
              <Settings className="size-4" />
              Set up trip
            </Link>
          </div>
        </CardContent>
      </Card>
    )
  }

  if (tripState === 'upcoming' && tripStart && tripEnd) {
    const daysUntil = getDaysUntil(tripStart)
    const countdownText = daysUntil === 1 ? 'Tomorrow!' : `${daysUntil} days to go`
    return (
      <Card className="gap-0 rounded-3xl border-border/70 bg-card p-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="flex items-center gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-primary dark:bg-rose-950/60">
              <Plane className="size-6 text-primary" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">{countdownText}</h2>
              <p className="text-sm text-muted-foreground">
                {formatDate(tripStart)} &ndash; {formatDate(tripEnd)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  if (tripState === 'in_progress' && tripStart && tripEnd) {
    const dayOfTrip = getDayOfTrip(tripStart)
    const totalDays = getTripLength(tripStart, tripEnd)
    return (
      <Card className="gap-0 rounded-3xl border-primary/20 bg-primary/5 p-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="flex items-center gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary/15">
              <MapPin className="size-6 text-primary" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">
                Day {dayOfTrip} of {totalDays}
              </h2>
              <p className="text-sm text-muted-foreground">
                Your Vegas trip is underway!
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  // completed
  if (tripStart && tripEnd) {
    return (
      <Card className="gap-0 rounded-3xl border-border/70 bg-card p-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="flex items-center gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-muted">
              <TrendingUp className="size-6 text-muted-foreground" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">Trip Complete</h2>
              <p className="text-sm text-muted-foreground">
                {formatDate(tripStart)} &ndash; {formatDate(tripEnd)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  return null
}

// ---------------------------------------------------------------------------
// Today's Schedule Card
// ---------------------------------------------------------------------------

function TodayScheduleCard({
  entries,
}: {
  entries: ReturnType<typeof useSchedule>['entries']
}) {
  return (
    <Card className="gap-0 rounded-3xl border-border/70 bg-card p-0 shadow-sm">
      <CardHeader className="px-5 pb-3 pt-5 sm:px-6 sm:pt-6">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="flex size-8 items-center justify-center rounded-xl bg-rose-100 text-primary dark:bg-rose-950/60">
              <Calendar className="size-4" />
            </span>
            Today&apos;s Schedule
          </CardTitle>
          <Link href="/schedule" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Full schedule &rarr;
          </Link>
        </div>
      </CardHeader>
      <CardContent className="px-5 pb-5 sm:px-6 sm:pb-6">
        {entries.length === 0 ? (
          <div className="text-center py-8">
            <Calendar className="size-8 mx-auto text-muted-foreground mb-2" />
            <p className="text-sm text-muted-foreground">No tournaments scheduled today</p>
            <Link
              href="/browse"
              className="text-xs text-primary hover:underline mt-1 inline-block"
            >
              Browse upcoming events
            </Link>
          </div>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const t = entry.tournament
              if (!t) return null
              const seriesName = t.series?.name ?? ''
              const colors = getSeriesColor(seriesName, t.series?.venue, t.name)
              return (
                <Link
                  key={entry.id}
                  href={`/tournament/${t.slug ?? t.id}`}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-accent"
                >
                  <div className={`size-2 rounded-full shrink-0 ${colors.dot}`} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{t.name}</div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      <span>{formatTime(t.start_time)}</span>
                      <span>&middot;</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {formatBuyIn(t.buy_in)}
                      </span>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`shrink-0 text-[10px] ${colors.bg} ${colors.text} border-0`}
                  >
                    {colors.label}
                  </Badge>
                </Link>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// This Week's Schedule Card
// ---------------------------------------------------------------------------

function WeekScheduleCard({
  entries,
  today,
}: {
  entries: ReturnType<typeof useSchedule>['entries']
  today: string
}) {
  const chartDays = Array.from({ length: 8 }, (_, index) => {
    const date = new Date(`${today}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    const dateKey = date.toISOString().split('T')[0]
    return {
      dateKey,
      label: date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      count: entries.filter((entry) => entry.tournament?.date === dateKey).length,
    }
  })
  const maxDailyEntries = Math.max(...chartDays.map((day) => day.count), 1)

  return (
    <Card className="gap-0 rounded-3xl border-border/70 bg-card p-0 shadow-sm">
      <CardHeader className="px-5 pb-3 pt-5 sm:px-6 sm:pt-6">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="flex size-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
              <Calendar className="size-4" />
            </span>
            This Week&apos;s Schedule
          </CardTitle>
          <Link href="/schedule" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Trip Planner &rarr;
          </Link>
        </div>
      </CardHeader>
      <CardContent className="px-5 pb-5 sm:px-6 sm:pb-6">
        <div
          role="img"
          aria-label={`Scheduled tournaments by day: ${chartDays.map((day) => `${day.label} ${day.count}`).join(', ')}`}
          className="mb-5 grid grid-cols-8 gap-2 rounded-2xl bg-muted/50 px-3 pb-3 pt-4"
        >
          {chartDays.map((day) => {
            const count = day.count
            const barHeight = count === 0 ? 5 : Math.max((count / maxDailyEntries) * 100, 14)
            return (
              <div key={day.dateKey} className="flex min-w-0 flex-col items-center gap-2">
                <span aria-hidden="true" className="h-4 text-xs font-semibold text-muted-foreground">
                  {count || ''}
                </span>
                <div className="flex h-16 w-full items-end rounded-full bg-background">
                  <div
                    aria-hidden="true"
                    className={`w-full rounded-full transition-[height] ${
                      count > 0 ? 'bg-gradient-to-t from-[#f27170] to-[#ed5b9c]' : 'bg-border'
                    }`}
                    style={{ height: `${barHeight}%` }}
                  />
                </div>
                <span aria-hidden="true" className="text-[11px] font-medium text-muted-foreground">
                  {day.label}
                </span>
              </div>
            )
          })}
        </div>
        {entries.length === 0 ? (
          <div className="text-center py-8">
            <Calendar className="size-8 mx-auto text-muted-foreground mb-2" />
            <p className="text-sm text-muted-foreground">No tournaments this week</p>
            <Link
              href="/browse"
              className="text-xs text-primary hover:underline mt-1 inline-block"
            >
              Browse upcoming events
            </Link>
          </div>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const t = entry.tournament
              if (!t) return null
              const seriesName = t.series?.name ?? ''
              const colors = getSeriesColor(seriesName, t.series?.venue, t.name)
              return (
                <Link
                  key={entry.id}
                  href={`/tournament/${t.slug ?? t.id}`}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-accent"
                >
                  <div className={`size-2 rounded-full shrink-0 ${colors.dot}`} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{t.name}</div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      <span>{formatDate(t.date)}</span>
                      <span>&middot;</span>
                      <span>{formatTime(t.start_time)}</span>
                      <span>&middot;</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {formatBuyIn(t.buy_in)}
                      </span>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`shrink-0 text-[10px] ${colors.bg} ${colors.text} border-0`}
                  >
                    {colors.label}
                  </Badge>
                </Link>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
