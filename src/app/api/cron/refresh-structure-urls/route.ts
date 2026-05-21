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
import JSZip from 'jszip'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * exceljs strips the location="page=N" attribute from worksheet hyperlinks
 * (it only surfaces the URL from the .rels file). Parse the raw XLSX XML
 * to recover the full URL with #page=N fragment, so each event's link
 * lands on its specific page of the master structures PDF.
 */
async function extractFullHyperlinkMap(xlsxBuffer: Buffer): Promise<Map<string, string>> {
  const zip = await JSZip.loadAsync(xlsxBuffer as unknown as ArrayBuffer)
  const sheetFile = zip.file('xl/worksheets/sheet1.xml')
  const relsFile = zip.file('xl/worksheets/_rels/sheet1.xml.rels')
  if (!sheetFile || !relsFile) return new Map()
  const sheetXml = await sheetFile.async('string')
  const relsXml = await relsFile.async('string')

  const rIdToUrl = new Map<string, string>()
  for (const m of relsXml.matchAll(/<Relationship\s+[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    rIdToUrl.set(m[1], m[2])
  }
  const refToFullUrl = new Map<string, string>()
  for (const m of sheetXml.matchAll(/<hyperlink\s+([^/]+)\/>/g)) {
    const attrs = m[1]
    const ref = (attrs.match(/\bref="([^"]+)"/) || [])[1]
    const rid = (attrs.match(/\br:id="([^"]+)"/) || [])[1]
    const loc = (attrs.match(/\blocation="([^"]+)"/) || [])[1]
    if (!ref || !rid) continue
    const url = rIdToUrl.get(rid)
    if (!url) continue
    refToFullUrl.set(ref, loc ? `${url}#${loc}` : url)
  }
  return refToFullUrl
}

export const runtime = 'nodejs'
export const maxDuration = 60 // 1 min — XLSX is small but matching takes some time

const SHEET_ID = '1G3A8aIf-4JlvjZeiSyZ9yUzTG_fY20cLqIL3Oe6zHu4'
const GID = '412372836'
const XLSX_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx&gid=${GID}`

interface Block {
  startCol: number
  label: string
  series_id: string
  lrOffset: number
  eventOffset: number
  buyInOffset: number
  reOffset: number
  guaranteeOffset: number | null
}

// Column layout per venue block, 0-based offset from startCol:
//   WSOP: Start(0), LR(1), Event(2), Buy-in(3), #Days-lvl(4), RE(5) — no GTD column
//   Other venues: Start(0), LR(1), Event(2), Buy-in(3), RE(4), Guarantee(5)
const VENUE_BLOCKS: Block[] = [
  { startCol: 2,  label: 'WSOP',          series_id: 'a0000000-0000-0000-0000-000000000001', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 5, guaranteeOffset: null },
  { startCol: 8,  label: 'Wynn',          series_id: 'e5c49d6b-ddff-4d5e-913f-25a951821e43', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 14, label: 'Venetian',      series_id: '3242c882-8ca4-4a9e-a7f1-173e7db682a6', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 20, label: 'Aria',          series_id: 'e34aa0d1-c363-4c4b-9f3a-15daa2631248', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 26, label: 'MGM Grand',     series_id: 'e3d06b2a-fdce-49ef-a07e-d4d198eb2ec8', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 32, label: 'Orleans',       series_id: '57f39667-917c-4b54-a29c-f3b8d2a8f997', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 38, label: 'South Point',   series_id: 'b238d8ca-4f9f-492f-a994-463ce777cd9f', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 44, label: 'Golden Nugget', series_id: 'e874eebf-abf5-481f-ae45-da66ff1d9457', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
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

function parseMoney(raw: string): number | null {
  return parseBuyIn(raw)
}

function parseTimeOfDay(cell: ExcelJS.Cell): string | null {
  if (!cell || cell.value == null) return null
  const v = cell.value as CellValue
  if (isDate(v)) {
    const d = v as Date
    const h = d.getUTCHours()
    const m = d.getUTCMinutes()
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  if (typeof v === 'string') {
    const m = v.match(/^(\d{1,2}):(\d{2})/)
    if (!m) return null
    return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`
  }
  return null
}

function normalizeRE(raw: string): string | null {
  if (!raw) return null
  const s = String(raw).trim()
  if (!s) return null
  if (s.toUpperCase() === 'UL') return 'Unlimited'
  return s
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
  late_reg_end_time: string | null
  guaranteed_prize: number | null
  reentries_allowed: string | null
  format: string | null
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
  const fullUrlByRef = await extractFullHyperlinkMap(buf)

  // Pre-load DB candidates (paginated; Supabase caps at 1000 rows/page)
  const svc = createAdminClient()
  const seriesIds = VENUE_BLOCKS.map((b) => b.series_id)
  const PAGE = 1000
  const allRows: DbRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await svc
      .from('tournaments')
      .select('id, series_id, name, date, buy_in, structure_url, late_reg_end_time, guaranteed_prize, reentries_allowed, format')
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

  // First pass: collect (match → sheet fields) pairs and count URL reuse.
  // A URL that appears across many events in the sheet is a venue-wide
  // master PDF (typical for WSOP / Wynn / Orleans / South Point), not a
  // per-event structure — those would point users to the wrong section.
  // Skip them in the write phase.
  interface PendingUpdate {
    target: DbRow
    sheet: {
      structure_url: string | null
      late_reg_end_time: string | null
      reentries_allowed: string | null
      guaranteed_prize: number | null
    }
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
      const eventName = cellText(eventCell)
      if (!eventName) continue
      // Prefer the full URL (with #page=N fragment) reconstructed from the
      // raw XML; fall back to exceljs's stripped version if the address
      // isn't in our map.
      const hyperlink = fullUrlByRef.get(eventCell.address) ?? cellHyperlink(eventCell)
      if (hyperlink) {
        stats.hyperlinksFound++
        urlReuse.set(hyperlink, (urlReuse.get(hyperlink) ?? 0) + 1)
      }

      const buyIn = parseBuyIn(cellText(ws.getRow(r).getCell(buyInCol)))
      const lateRegEnd = parseTimeOfDay(ws.getRow(r).getCell(block.startCol + block.lrOffset))
      const re = normalizeRE(cellText(ws.getRow(r).getCell(block.startCol + block.reOffset)))
      const guarantee =
        block.guaranteeOffset != null
          ? parseMoney(cellText(ws.getRow(r).getCell(block.startCol + block.guaranteeOffset)))
          : null

      const key = `${block.series_id}|${currentDate}`
      const candidates = candidatesByKey.get(key)
      const matchResult = pickBestMatch(candidates, eventName, buyIn)

      if (matchResult) {
        stats.matched++
        pending.push({
          target: matchResult.match,
          sheet: {
            structure_url: hyperlink,
            late_reg_end_time: lateRegEnd,
            reentries_allowed: re,
            guaranteed_prize: guarantee,
          },
        })
      } else {
        stats.unmatched++
      }
    }
  }

  // Second pass: build per-row patches and write. Per-field rules:
  //   structure_url      → write if non-monolithic AND differs from current
  //   late_reg_end_time  → fill only when current is null
  //   reentries_allowed  → always write when sheet has a value
  //   guaranteed_prize   → fill only when current is null or zero
  for (const u of pending) {
    const patch: Record<string, string | number> = {}
    const url = u.sheet.structure_url
    if (url) {
      if ((urlReuse.get(url) ?? 0) > MONOLITHIC_THRESHOLD) {
        stats.skippedMonolithic++
      } else if (u.target.structure_url !== url) {
        patch.structure_url = url
      }
    }
    if (u.sheet.late_reg_end_time && !u.target.late_reg_end_time) {
      patch.late_reg_end_time = u.sheet.late_reg_end_time
    }
    if (u.sheet.reentries_allowed && u.target.reentries_allowed !== u.sheet.reentries_allowed) {
      patch.reentries_allowed = u.sheet.reentries_allowed
    }
    // Correct stale format="Freezeout" when the row actually allows re-entries.
    const effectiveRE = (patch.reentries_allowed as string | undefined) ?? u.target.reentries_allowed
    if (
      effectiveRE &&
      effectiveRE !== 'Freezeout' &&
      effectiveRE !== '0' &&
      u.target.format === 'Freezeout'
    ) {
      patch.format = 'Re-entry'
    }
    if (u.sheet.guaranteed_prize != null && (u.target.guaranteed_prize == null || u.target.guaranteed_prize === 0)) {
      patch.guaranteed_prize = u.sheet.guaranteed_prize
    }
    if (Object.keys(patch).length === 0) continue
    const { error } = await svc.from('tournaments').update(patch).eq('id', u.target.id)
    if (!error) stats.updated++
  }

  return NextResponse.json({
    status: 'ok',
    durationMs: Date.now() - startedAt,
    rowsLoadedFromDb: allRows.length,
    ...stats,
  })
}
