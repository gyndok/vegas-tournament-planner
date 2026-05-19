/**
 * Cron API route: weekly refresh of tournaments.structure_url from the
 * SpaceyFCB community-maintained 2026 Vegas Summer Poker Schedule.
 *
 * Same logic as scripts/backfill/backfill_structure_urls.js, ported to
 * the route runtime so we don't have to remember to run a script when
 * the sheet author publishes updates.
 *
 * Triggered by Vercel Cron (see vercel.json — Mondays 17:00 UTC) or
 * manually via:
 *   curl -H "Authorization: Bearer <CRON_SECRET>" /api/cron/refresh-structure-urls
 */

import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const maxDuration = 60 // 1 min — XLSX is small but matching takes some time

const SHEET_ID = '1G3A8aIf-4JlvjZeiSyZ9yUzTG_fY20cLqIL3Oe6zHu4'
const GID = '412372836'
const XLSX_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx&gid=${GID}`

interface Block {
  startCol: number
  buyInOffset: number
  eventOffset: number
  label: string
  series_id: string
}

const VENUE_BLOCKS: Block[] = [
  { startCol: 2,  buyInOffset: 3, eventOffset: 2, label: 'WSOP',          series_id: 'a0000000-0000-0000-0000-000000000001' },
  { startCol: 8,  buyInOffset: 3, eventOffset: 2, label: 'Wynn',          series_id: 'e5c49d6b-ddff-4d5e-913f-25a951821e43' },
  { startCol: 14, buyInOffset: 3, eventOffset: 2, label: 'Venetian',      series_id: '3242c882-8ca4-4a9e-a7f1-173e7db682a6' },
  { startCol: 20, buyInOffset: 3, eventOffset: 2, label: 'Aria',          series_id: 'e34aa0d1-c363-4c4b-9f3a-15daa2631248' },
  { startCol: 26, buyInOffset: 3, eventOffset: 2, label: 'MGM Grand',     series_id: 'e3d06b2a-fdce-49ef-a07e-d4d198eb2ec8' },
  { startCol: 32, buyInOffset: 3, eventOffset: 2, label: 'Orleans',       series_id: '57f39667-917c-4b54-a29c-f3b8d2a8f997' },
  { startCol: 38, buyInOffset: 3, eventOffset: 2, label: 'South Point',   series_id: 'b238d8ca-4f9f-492f-a994-463ce777cd9f' },
  { startCol: 44, buyInOffset: 3, eventOffset: 2, label: 'Golden Nugget', series_id: 'e874eebf-abf5-481f-ae45-da66ff1d9457' },
]

type CellValue = ExcelJS.CellValue

function isDate(v: unknown): v is Date {
  return Object.prototype.toString.call(v) === '[object Date]'
}

function parseSheetDate(cell: ExcelJS.Cell, year: number): string | null {
  const v = cell.value as CellValue
  if (v == null) return null
  if (isDate(v)) {
    const d = v as Date
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const day = d.getUTCDate()
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  if (typeof v === 'string') {
    const m = v.match(/(\d{1,2})\/(\d{1,2})/)
    if (!m) return null
    return `${year}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`
  }
  return null
}

function parseBuyIn(raw: string): number | null {
  if (!raw) return null
  const s = String(raw).replace(/[^0-9.]/g, '')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n) : null
}

function cellText(cell: ExcelJS.Cell): string {
  if (!cell || cell.value == null) return ''
  const v = cell.value as CellValue
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (isDate(v)) return ''
  if (typeof v === 'object') {
    const obj = v as { text?: string; richText?: Array<{ text: string }>; hyperlink?: string }
    if (obj.richText) return obj.richText.map((r) => r.text).join('')
    if (obj.text) return String(obj.text)
  }
  return ''
}

function cellHyperlink(cell: ExcelJS.Cell): string | null {
  if (!cell || cell.value == null) return null
  const v = cell.value as CellValue
  if (typeof v === 'object' && !isDate(v)) {
    const obj = v as { hyperlink?: string }
    if (obj.hyperlink) return obj.hyperlink
  }
  // exceljs also surfaces cell.hyperlink directly for some shapes
  const hl = (cell as unknown as { hyperlink?: string | { target?: string } }).hyperlink
  if (typeof hl === 'string') return hl
  if (hl && typeof hl === 'object' && hl.target) return hl.target
  return null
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

interface DbRow {
  id: string
  series_id: string
  name: string
  date: string
  buy_in: number | null
  structure_url: string | null
}

function pickBestMatch(
  candidates: DbRow[] | undefined,
  name: string,
  buyIn: number | null
): { match: DbRow; score: number } | null {
  if (!candidates || candidates.length === 0) return null
  let best: DbRow | null = null
  let bestScore = -1
  for (const t of candidates) {
    let score = 0
    if (buyIn != null && t.buy_in === buyIn) score += 0.5
    else if (buyIn != null && t.buy_in != null && Math.abs(t.buy_in - buyIn) <= 100) score += 0.25
    score += tokenJaccard(t.name, name) * 0.6
    if (score > bestScore) {
      bestScore = score
      best = t
    }
  }
  return best && bestScore >= 0.35 ? { match: best, score: bestScore } : null
}

export async function GET(request: NextRequest) {
  // Auth gate
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()

  // Download XLSX
  const res = await fetch(XLSX_URL)
  if (!res.ok) {
    return NextResponse.json(
      { error: `Download failed: ${res.status}` },
      { status: 502 }
    )
  }
  const buf = Buffer.from(await res.arrayBuffer())

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf as unknown as ArrayBuffer)
  const ws = wb.worksheets[0]

  // Pre-load DB candidates (paginated; Supabase caps at 1000 rows/page)
  const svc = createAdminClient()
  const seriesIds = VENUE_BLOCKS.map((b) => b.series_id)
  const PAGE = 1000
  const allRows: DbRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from('tournaments')
      .select('id, series_id, name, date, buy_in, structure_url')
      .in('series_id', seriesIds)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (!data || data.length === 0) break
    allRows.push(...(data as DbRow[]))
    if (data.length < PAGE) break
  }
  const candidatesByKey = new Map<string, DbRow[]>()
  for (const t of allRows) {
    const key = `${t.series_id}|${t.date}`
    const arr = candidatesByKey.get(key) ?? []
    arr.push(t)
    candidatesByKey.set(key, arr)
  }

  // First pass: collect candidate updates and count URL reuse. A URL that
  // appears across many events in the sheet is a venue-wide master PDF
  // (typical for WSOP / Wynn / Orleans / South Point), not a per-event
  // structure — those would point users to the wrong section. Skip them
  // on the second pass.
  interface PendingUpdate {
    targetId: string
    currentUrl: string | null
    newUrl: string
  }
  const pending: PendingUpdate[] = []
  const urlReuse = new Map<string, number>()
  let currentDate: string | null = null
  const DATA_START_ROW = 8
  const stats = {
    hyperlinksFound: 0,
    matched: 0,
    updated: 0,
    unmatched: 0,
    skippedMonolithic: 0,
  }
  const MONOLITHIC_THRESHOLD = 30

  for (let r = DATA_START_ROW; r <= ws.rowCount; r++) {
    const dateCell = ws.getRow(r).getCell(1)
    const parsed = parseSheetDate(dateCell, 2026)
    if (parsed) currentDate = parsed
    if (!currentDate) continue

    for (const block of VENUE_BLOCKS) {
      const eventCol = block.startCol + block.eventOffset
      const buyInCol = block.startCol + block.buyInOffset
      const eventCell = ws.getRow(r).getCell(eventCol)
      const hyperlink = cellHyperlink(eventCell)
      if (!hyperlink) continue
      const eventName = cellText(eventCell)
      if (!eventName) continue
      stats.hyperlinksFound++
      urlReuse.set(hyperlink, (urlReuse.get(hyperlink) ?? 0) + 1)

      const buyIn = parseBuyIn(cellText(ws.getRow(r).getCell(buyInCol)))
      const key = `${block.series_id}|${currentDate}`
      const candidates = candidatesByKey.get(key)
      const matchResult = pickBestMatch(candidates, eventName, buyIn)

      if (matchResult) {
        stats.matched++
        pending.push({
          targetId: matchResult.match.id,
          currentUrl: matchResult.match.structure_url,
          newUrl: hyperlink,
        })
      } else {
        stats.unmatched++
      }
    }
  }

  // Second pass: apply updates, but skip any URL used as a master doc.
  for (const u of pending) {
    if ((urlReuse.get(u.newUrl) ?? 0) > MONOLITHIC_THRESHOLD) {
      stats.skippedMonolithic++
      continue
    }
    if (u.currentUrl === u.newUrl) continue
    const { error } = await svc
      .from('tournaments')
      .update({ structure_url: u.newUrl })
      .eq('id', u.targetId)
    if (!error) stats.updated++
  }

  return NextResponse.json({
    status: 'ok',
    durationMs: Date.now() - startedAt,
    rowsLoadedFromDb: allRows.length,
    ...stats,
  })
}
