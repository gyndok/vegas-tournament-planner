/**
 * Weekly cron: refresh rake_pct, structure_url, and table_size from Kim
 * Unger's wizardofviz site (https://wizardofviz.github.io/summer_vegas_poker/).
 * The page embeds the full dataset as `const EVENTS = [...]` inside HTML,
 * so one fetch + regex gets everything.
 *
 * Triggered by Vercel Cron (vercel.json — Tuesdays 17:30 UTC) or manually:
 *   curl -H "Authorization: Bearer <CRON_SECRET>" /api/cron/refresh-wizardofviz
 */

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const maxDuration = 60

const SOURCE_URL = 'https://wizardofviz.github.io/summer_vegas_poker/'

const LOCATION_TO_SERIES_ID: Record<string, string> = {
  Aria:                    'e34aa0d1-c363-4c4b-9f3a-15daa2631248',
  'Horseshoe/Paris (WSOP)':'a0000000-0000-0000-0000-000000000001',
  Venetian:                '3242c882-8ca4-4a9e-a7f1-173e7db682a6',
  'South Point':           'b238d8ca-4f9f-492f-a994-463ce777cd9f',
  Wynn:                    'e5c49d6b-ddff-4d5e-913f-25a951821e43',
  Orleans:                 '57f39667-917c-4b54-a29c-f3b8d2a8f997',
  'Golden Nugget':         'e874eebf-abf5-481f-ae45-da66ff1d9457',
  MGM:                     'e3d06b2a-fdce-49ef-a07e-d4d198eb2ec8',
  'Caesars Palace':        'b5273c5c-c1f1-479f-910e-45324e788c0a',
}

interface SourceEvent {
  Location?: string
  DATE?: string
  Event?: string
  Game?: string
  'Buy-in'?: number
  'Rake %'?: number
  'Structure Url'?: string
  Handed?: number
}

interface DbRow {
  id: string
  series_id: string
  name: string
  date: string
  buy_in: number | null
  rake_pct: number | null
  structure_url: string | null
  table_size: number | null
  game_type: string | null
}

function normalize(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenJaccard(a: string, b: string): number {
  const ta = new Set(normalize(a).split(' ').filter(Boolean))
  const tb = new Set(normalize(b).split(' ').filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return inter / (ta.size + tb.size - inter)
}

function gameKey(s: string | null | undefined): string | null {
  const u = String(s || '').toUpperCase()
  if (u.includes('PLO HI') || u.includes('PLO/8') || u.includes('PLO8') || u.includes('OMAHA HI-LO') || u.includes('O/8') || u.includes('OMAHA 8')) return 'O8'
  if (u.includes('BIG O')) return 'BIGO'
  if (u.includes('PLO') || u.includes('OMAHA')) return 'PLO'
  if (u.includes('STUD HI') || u.includes('STUD 8') || u.includes('STUD/8')) return 'STUD8'
  if (u.includes('STUD')) return 'STUD'
  if (u.includes('RAZZ')) return 'RAZZ'
  if (u.includes('HORSE') || u.includes('MIXED') || u.includes('DEALERS CHOICE') || u.includes('8-GAME')) return 'MIXED'
  if (u.includes('2-7') || u.includes('LOWBALL') || u.includes('TRIPLE DRAW')) return 'DRAW'
  if (u.includes('SHORT DECK')) return 'SHORTDECK'
  if (u.includes('LIMIT HOLD')) return 'LHE'
  if (u.includes('NLH') || u.includes('NLHE') || u.includes('NO-LIMIT HOLD') || u.includes('NO LIMIT HOLD') || u.includes("HOLD'EM")) return 'NLH'
  return null
}

function pickBestMatch(
  candidates: DbRow[] | undefined,
  name: string,
  buyIn: number | null,
  sourceGameKey: string | null
): { match: DbRow; score: number } | null {
  if (!candidates || candidates.length === 0) return null
  let best: DbRow | null = null
  let bestScore = -1
  for (const t of candidates) {
    if (sourceGameKey) {
      const dbKey = gameKey(t.game_type) || gameKey(t.name)
      if (dbKey && dbKey !== sourceGameKey) continue
    }
    let score = 0
    if (buyIn != null && t.buy_in === buyIn) score += 0.5
    else if (buyIn != null && t.buy_in != null && Math.abs(t.buy_in - buyIn) <= 100) score += 0.25
    score += tokenJaccard(t.name, name) * 0.6
    if (score > bestScore) {
      bestScore = score
      best = t
    }
  }
  return best && bestScore >= 0.45 ? { match: best, score: bestScore } : null
}

export async function GET(request: NextRequest) {
  const auth = request.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()
  const res = await fetch(SOURCE_URL)
  if (!res.ok) {
    return NextResponse.json({ error: `Download failed: ${res.status}` }, { status: 502 })
  }
  const html = await res.text()
  const m = html.match(/const EVENTS = (\[[\s\S]*?\]);/)
  if (!m) {
    return NextResponse.json({ error: 'EVENTS array not found in HTML' }, { status: 500 })
  }
  const events = JSON.parse(m[1]) as SourceEvent[]

  // Count URL reuse so we can prefer per-event URLs over master docs.
  const urlReuse = new Map<string, number>()
  for (const e of events) {
    const u = e['Structure Url']
    if (u && typeof u === 'string') urlReuse.set(u, (urlReuse.get(u) ?? 0) + 1)
  }

  const svc = createAdminClient()
  const seriesIds = [...new Set(Object.values(LOCATION_TO_SERIES_ID))]
  const PAGE = 1000
  const allRows: DbRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from('tournaments')
      .select('id, series_id, name, date, buy_in, rake_pct, structure_url, table_size, game_type')
      .in('series_id', seriesIds)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data || data.length === 0) break
    allRows.push(...(data as DbRow[]))
    if (data.length < PAGE) break
  }
  const candidatesByKey = new Map<string, DbRow[]>()
  for (const t of allRows) {
    const k = `${t.series_id}|${t.date}`
    const arr = candidatesByKey.get(k) ?? []
    arr.push(t)
    candidatesByKey.set(k, arr)
  }

  const stats = {
    sourceEvents: events.length,
    matched: 0,
    unmatched: 0,
    skipped: 0,
    rakeWrites: 0,
    structureWrites: 0,
    tableSizeWrites: 0,
    updated: 0,
  }

  for (const e of events) {
    const sid = e.Location ? LOCATION_TO_SERIES_ID[e.Location] : undefined
    if (!sid) { stats.skipped++; continue }
    const date = String(e.DATE || '').slice(0, 10)
    if (!date) { stats.skipped++; continue }
    const name = String(e.Event || '')
    if (name.includes('--Restart--') || /\bDay\s+[2-9]\b/i.test(name)) {
      stats.skipped++
      continue
    }
    const buyIn = typeof e['Buy-in'] === 'number' ? e['Buy-in'] : null
    const sourceGameKey = gameKey(e.Game) || gameKey(name)
    const candidates = candidatesByKey.get(`${sid}|${date}`)
    const m = pickBestMatch(candidates, name, buyIn, sourceGameKey)
    if (!m) { stats.unmatched++; continue }
    stats.matched++

    const patch: Record<string, string | number> = {}
    const rake = typeof e['Rake %'] === 'number' ? e['Rake %'] : null
    if (rake != null) {
      const current = m.match.rake_pct == null ? null : Number(m.match.rake_pct)
      if (current == null || Math.abs(current - rake) > 0.0005) {
        patch.rake_pct = Number(rake.toFixed(4))
        stats.rakeWrites++
      }
    }
    const newUrl = typeof e['Structure Url'] === 'string' ? e['Structure Url'] : null
    if (newUrl) {
      const newReuse = urlReuse.get(newUrl) ?? 1
      if (!m.match.structure_url) {
        patch.structure_url = newUrl
        stats.structureWrites++
      } else if (m.match.structure_url !== newUrl && newReuse <= 2) {
        patch.structure_url = newUrl
        stats.structureWrites++
      }
    }
    const handed = typeof e.Handed === 'number' ? e.Handed : null
    if (handed != null && m.match.table_size == null) {
      patch.table_size = handed
      stats.tableSizeWrites++
    }
    if (Object.keys(patch).length === 0) continue
    const { error } = await svc.from('tournaments').update(patch).eq('id', m.match.id)
    if (!error) stats.updated++
  }

  return NextResponse.json({
    status: 'ok',
    durationMs: Date.now() - startedAt,
    ...stats,
  })
}
