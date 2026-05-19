/**
 * Admin stats endpoint. Returns site KPIs in one JSON payload for the
 * /admin Stats tab. Service-role queries — auth-gated by ADMIN_EMAILS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdminEmail } from '@/lib/admin'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

interface DayBucket {
  date: string
  count: number
}

interface VenueAdds {
  venue: string
  adds: number
}

interface StatsResponse {
  generatedAt: string
  users: {
    total: number
    new7d: number
    new30d: number
    new90d: number
    dau: number
    wau: number
    mau: number
    signupsByDay: DayBucket[]
  }
  pools: {
    total: number
    byStatus: Record<string, number>
    new7d: number
    new30d: number
    avgMembers: number
    completionRate: number | null
    flaggedStrikes: number
    poolsByDay: DayBucket[]
  }
  engagement: {
    scheduleAdds: number
    customTournaments: number
    resultsLogged: number
    favorites: number
    netProfitLoggedUsd: number
    activeUsers7d: number
  }
  content: {
    totalTournaments: number
    totalSeries: number
    topVenuesByAdds: VenueAdds[]
  }
  ai: {
    today: {
      date: string
      requests: number
      costUsd: number
      capUsd: number
      capRemainingUsd: number
    }
    last30dCostUsd: number
    last30dRequests: number
    cacheHitRate: number | null
  }
  notes: {
    dauCaveat: string
    trafficLink: string
  }
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10)
}

function daysAgoIso(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString()
}

function buildDayBuckets(timestamps: string[], days: number): DayBucket[] {
  const buckets = new Map<string, number>()
  const today = new Date()
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today)
    d.setUTCDate(d.getUTCDate() - i)
    buckets.set(d.toISOString().slice(0, 10), 0)
  }
  for (const ts of timestamps) {
    const key = dateOnly(ts)
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1)
  }
  return Array.from(buckets.entries()).map(([date, count]) => ({ date, count }))
}

export async function GET(_req: NextRequest) {
  const t0 = Date.now()
  const lap = (label: string) => console.log(`[stats] +${Date.now() - t0}ms ${label}`)

  const supabase = await createClient()
  lap('createClient')
  const { data: { user } } = await supabase.auth.getUser()
  lap(`getUser email=${user?.email ?? 'none'}`)
  if (!user?.email || !isAdminEmail(user.email)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const svc = createAdminClient()
  lap('createAdminClient')
  const now = new Date()
  const iso7 = daysAgoIso(7)
  const iso30 = daysAgoIso(30)
  const iso90 = daysAgoIso(90)
  const iso1 = daysAgoIso(1)

  // ---------- Users (via auth.admin.listUsers, paginated) ----------
  const allUsers: { id: string; created_at: string; last_sign_in_at: string | null; email?: string }[] = []
  let page = 1
  while (true) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) {
      lap(`listUsers ERR ${error.message}`)
      break
    }
    for (const u of data.users) {
      allUsers.push({
        id: u.id,
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at ?? null,
        email: u.email ?? undefined,
      })
    }
    if (data.users.length < 1000) break
    page += 1
    if (page > 20) break
  }
  lap(`listUsers total=${allUsers.length}`)

  const totalUsers = allUsers.length
  const new7d = allUsers.filter(u => u.created_at >= iso7).length
  const new30d = allUsers.filter(u => u.created_at >= iso30).length
  const new90d = allUsers.filter(u => u.created_at >= iso90).length
  const dau = allUsers.filter(u => u.last_sign_in_at && u.last_sign_in_at >= iso1).length
  const wau = allUsers.filter(u => u.last_sign_in_at && u.last_sign_in_at >= iso7).length
  const mau = allUsers.filter(u => u.last_sign_in_at && u.last_sign_in_at >= iso30).length
  const signupsByDay = buildDayBuckets(allUsers.map(u => u.created_at), 30)

  // ---------- Pools ----------
  const { data: pools } = await svc
    .from('pools')
    .select('id, status, created_at, cancel_strikes')
  lap(`pools rows=${pools?.length ?? 'null'}`)

  const allPools = pools ?? []
  const byStatus: Record<string, number> = {}
  for (const p of allPools) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1
  const totalPools = allPools.length
  const poolsNew7d = allPools.filter(p => p.created_at >= iso7).length
  const poolsNew30d = allPools.filter(p => p.created_at >= iso30).length
  const ended = byStatus['ended'] ?? 0
  const cancelled = byStatus['cancelled'] ?? 0
  const terminalTotal = ended + cancelled
  const completionRate = terminalTotal > 0 ? ended / terminalTotal : null
  const flaggedStrikes = allPools.filter(p => (p.cancel_strikes ?? 0) > 0).length
  const poolsByDay = buildDayBuckets(allPools.map(p => p.created_at), 30)

  const { count: totalMembers } = await svc
    .from('pool_members')
    .select('id', { count: 'exact', head: true })
  lap(`pool_members count=${totalMembers ?? 'null'}`)
  const avgMembers = totalPools > 0 ? (totalMembers ?? 0) / totalPools : 0

  // ---------- Engagement ----------
  const [
    scheduleCountRes,
    customCountRes,
    resultsCountRes,
    favoritesCountRes,
  ] = await Promise.all([
    svc.from('user_schedule').select('id', { count: 'exact', head: true }),
    svc.from('custom_tournaments').select('id', { count: 'exact', head: true }),
    svc.from('tournament_results').select('id', { count: 'exact', head: true }),
    svc.from('user_favorites').select('id', { count: 'exact', head: true }),
  ])
  lap('engagement counts')

  // Sum of net P&L across logged results. result_amount is already the signed
  // profit/loss the user entered (cash_out - buy_in computed in the UI).
  const { data: resultsRows } = await svc
    .from('tournament_results')
    .select('result_amount')
  let netProfit = 0
  for (const r of resultsRows ?? []) {
    netProfit += Number(r.result_amount ?? 0)
  }
  lap(`results rows=${resultsRows?.length ?? 'null'}`)

  // Active users last 7d: union of user_ids that appeared in schedule, results,
  // pool_members, or user_favorites in the last 7 days.
  const sevenAgo = iso7
  const [actSched, actRes, actPool, actFav] = await Promise.all([
    svc.from('user_schedule').select('user_id').gte('created_at', sevenAgo),
    svc.from('tournament_results').select('user_id').gte('created_at', sevenAgo),
    svc.from('pool_members').select('user_id').gte('joined_at', sevenAgo),
    svc.from('user_favorites').select('user_id').gte('created_at', sevenAgo),
  ])
  const active = new Set<string>()
  for (const r of actSched.data ?? []) if (r.user_id) active.add(r.user_id)
  for (const r of actRes.data ?? []) if (r.user_id) active.add(r.user_id)
  for (const r of actPool.data ?? []) if (r.user_id) active.add(r.user_id)
  for (const r of actFav.data ?? []) if (r.user_id) active.add(r.user_id)
  lap(`active 7d size=${active.size}`)

  // ---------- Content ----------
  const [tournamentsCountRes, seriesCountRes] = await Promise.all([
    svc.from('tournaments').select('id', { count: 'exact', head: true }),
    svc.from('series').select('id', { count: 'exact', head: true }),
  ])

  // Top venues by scheduled adds — join user_schedule → tournaments → series.
  // Pull all user_schedule rows with their tournament's series.venue, then
  // aggregate in JS.
  const { data: scheduleVenueRows } = await svc
    .from('user_schedule')
    .select('tournament:tournament_id(series:series_id(venue))')
  lap(`schedule deep join rows=${scheduleVenueRows?.length ?? 'null'}`)

  const venueCounts = new Map<string, number>()
  for (const row of scheduleVenueRows ?? []) {
    const venue =
      (row.tournament as unknown as { series?: { venue?: string } } | null)
        ?.series?.venue
    if (!venue) continue
    venueCounts.set(venue, (venueCounts.get(venue) ?? 0) + 1)
  }
  const topVenuesByAdds: VenueAdds[] = Array.from(venueCounts.entries())
    .map(([venue, adds]) => ({ venue, adds }))
    .sort((a, b) => b.adds - a.adds)
    .slice(0, 10)

  // ---------- AI usage ----------
  const todayDate = new Date().toISOString().slice(0, 10)
  const thirtyAgo = new Date()
  thirtyAgo.setUTCDate(thirtyAgo.getUTCDate() - 30)
  const thirtyAgoDate = thirtyAgo.toISOString().slice(0, 10)

  const { data: usageRows, error: usageErr } = await svc
    .from('chat_usage')
    .select('date, request_count, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cost_usd')
    .gte('date', thirtyAgoDate)
  lap(`chat_usage rows=${usageRows?.length ?? 'null'} err=${usageErr?.message ?? 'none'}`)

  const todayRow = usageRows?.find(r => r.date === todayDate)
  const last30Cost = (usageRows ?? []).reduce(
    (sum, r) => sum + Number(r.cost_usd ?? 0),
    0
  )
  const last30Requests = (usageRows ?? []).reduce(
    (sum, r) => sum + Number(r.request_count ?? 0),
    0
  )
  // Cache hit rate over the last 30d: cache_read / (cache_read + input_tokens).
  // input_tokens here is the uncached input, so this denominator is "total
  // input prompt tokens" minus the cache-write count we paid full price for.
  const totalCacheRead = (usageRows ?? []).reduce(
    (sum, r) => sum + Number(r.cache_read_input_tokens ?? 0),
    0
  )
  const totalUncachedInput = (usageRows ?? []).reduce(
    (sum, r) => sum + Number(r.input_tokens ?? 0),
    0
  )
  const cacheDenom = totalCacheRead + totalUncachedInput
  const cacheHitRate = cacheDenom > 0 ? totalCacheRead / cacheDenom : null

  const capRaw = Number(process.env.CHAT_DAILY_COST_CAP_USD ?? '50')
  const capUsd = Number.isFinite(capRaw) && capRaw > 0 ? capRaw : 50
  const todayCost = Number(todayRow?.cost_usd ?? 0)
  const aiStats = {
    today: {
      date: todayDate,
      requests: Number(todayRow?.request_count ?? 0),
      costUsd: todayCost,
      capUsd,
      capRemainingUsd: Math.max(0, capUsd - todayCost),
    },
    last30dCostUsd: last30Cost,
    last30dRequests: last30Requests,
    cacheHitRate,
  }

  const response: StatsResponse = {
    generatedAt: now.toISOString(),
    users: {
      total: totalUsers,
      new7d,
      new30d,
      new90d,
      dau,
      wau,
      mau,
      signupsByDay,
    },
    pools: {
      total: totalPools,
      byStatus,
      new7d: poolsNew7d,
      new30d: poolsNew30d,
      avgMembers,
      completionRate,
      flaggedStrikes,
      poolsByDay,
    },
    engagement: {
      scheduleAdds: scheduleCountRes.count ?? 0,
      customTournaments: customCountRes.count ?? 0,
      resultsLogged: resultsCountRes.count ?? 0,
      favorites: favoritesCountRes.count ?? 0,
      netProfitLoggedUsd: Math.round(netProfit),
      activeUsers7d: active.size,
    },
    content: {
      totalTournaments: tournamentsCountRes.count ?? 0,
      totalSeries: seriesCountRes.count ?? 0,
      topVenuesByAdds,
    },
    ai: aiStats,
    notes: {
      dauCaveat:
        'DAU/WAU/MAU is based on auth last_sign_in_at, which only updates on token refresh (~hourly). It is a lower-bound proxy, not a true page-view metric — see Vercel Analytics for traffic.',
      trafficLink: 'https://vercel.com/dashboard',
    },
  }

  lap(`return total=${Date.now() - t0}ms`)
  return NextResponse.json(response)
}
