#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * One-shot importer: pull structure-PDF hyperlinks from SpaceyFCB's 2026
 * Vegas Summer Poker Schedule Google Sheet and write them into
 * tournaments.structure_url on the matching rows.
 *
 * The sheet stores hyperlinks per event cell. CSV exports strip the URL,
 * so we have to download the XLSX form and parse it. The columns are
 * grouped per venue:
 *
 *   col 1:       Date (shared, often blank — value carries down within a date)
 *   cols 2..7:   WSOP   — Start, LR, Event, Buy-in, #Days-lvl, RE
 *   cols 8..13:  Wynn   — Start, LR, Event, Buy-in, RE, Guarantee
 *   cols 14..19: Venetian
 *   cols 20..25: Aria/PokerGO
 *   cols 26..31: MGM Grand
 *   cols 32..37: Orleans
 *   cols 38..43: South Point
 *   cols 44..49: Golden Nugget
 *
 * Within each block, the Event cell (third in the block for non-WSOP,
 * third for WSOP too) is the one that carries the hyperlink.
 *
 * Matching strategy per row:
 *   1) Filter our tournaments to (series_id, date)
 *   2) Prefer exact buy_in match
 *   3) Tiebreak with name token-overlap (Jaccard) >= 0.4
 *
 * Run with:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/backfill/backfill_structure_urls.js [--dry-run]
 *
 * Re-running is safe: rows are UPDATE'd in place (no duplicates created).
 */

const fs = require('fs')
const path = require('path')
const ExcelJS = require('exceljs')
const JSZip = require('jszip')
const { createClient } = require('@supabase/supabase-js')

/**
 * exceljs strips the location="page=N" attribute from worksheet hyperlinks
 * (it only surfaces the URL from the .rels file). We need the full URL
 * including the #page= fragment so each event's link lands on the right
 * page of the master structures PDF. Parse the two XLSX XML files
 * directly to recover the mapping.
 */
async function extractFullHyperlinkMap(xlsxBuffer) {
  const zip = await JSZip.loadAsync(xlsxBuffer)
  const sheetFile = zip.file('xl/worksheets/sheet1.xml')
  const relsFile = zip.file('xl/worksheets/_rels/sheet1.xml.rels')
  if (!sheetFile || !relsFile) return new Map()
  const sheetXml = await sheetFile.async('string')
  const relsXml = await relsFile.async('string')

  const rIdToUrl = new Map()
  for (const m of relsXml.matchAll(/<Relationship\s+[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    rIdToUrl.set(m[1], m[2])
  }
  const refToFullUrl = new Map()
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

const SHEET_ID = '1G3A8aIf-4JlvjZeiSyZ9yUzTG_fY20cLqIL3Oe6zHu4'
const GID = '412372836'
const XLSX_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx&gid=${GID}`
const LOCAL_XLSX = path.join('/tmp', 'spacey_2026_schedule.xlsx')
const DRY_RUN = process.argv.includes('--dry-run')

// Column layout per venue block, 0-based offset from the block's startCol:
//   WSOP: Start(0), LR(1), Event(2), Buy-in(3), #Days-lvl(4), RE(5)  — no Guarantee column
//   Other venues: Start(0), LR(1), Event(2), Buy-in(3), RE(4), Guarantee(5)
const VENUE_BLOCKS = [
  { startCol: 2,  label: 'WSOP',          series_id: 'a0000000-0000-0000-0000-000000000001', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 5, guaranteeOffset: null },
  { startCol: 8,  label: 'Wynn',          series_id: 'e5c49d6b-ddff-4d5e-913f-25a951821e43', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 14, label: 'Venetian',      series_id: '3242c882-8ca4-4a9e-a7f1-173e7db682a6', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 20, label: 'Aria',          series_id: 'e34aa0d1-c363-4c4b-9f3a-15daa2631248', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 26, label: 'MGM Grand',     series_id: 'e3d06b2a-fdce-49ef-a07e-d4d198eb2ec8', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 32, label: 'Orleans',       series_id: '57f39667-917c-4b54-a29c-f3b8d2a8f997', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 38, label: 'South Point',   series_id: 'b238d8ca-4f9f-492f-a994-463ce777cd9f', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
  { startCol: 44, label: 'Golden Nugget', series_id: 'e874eebf-abf5-481f-ae45-da66ff1d9457', lrOffset: 1, eventOffset: 2, buyInOffset: 3, reOffset: 4, guaranteeOffset: 5 },
]

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const supabase = createClient(url, key, { auth: { persistSession: false } })

async function downloadXlsx() {
  console.log(`Downloading XLSX from Google Sheets…`)
  const res = await fetch(XLSX_URL)
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${res.statusText}`)
  const buf = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(LOCAL_XLSX, buf)
  console.log(`Saved ${buf.length} bytes to ${LOCAL_XLSX}`)
}

function parseSheetDate(cell, year) {
  // In the XLSX form, the date cell is typically a Date object. CSV exports
  // come through as "Mon 18/5"; we handle both for safety.
  if (!cell) return null
  const v = cell.value
  if (v instanceof Date) {
    // Excel dates are timezone-naive UTC; use the UTC components to avoid
    // off-by-one when the host is in a non-UTC zone.
    const y = v.getUTCFullYear()
    const m = v.getUTCMonth() + 1
    const d = v.getUTCDate()
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  if (typeof v === 'string') {
    const m = v.match(/(\d{1,2})\/(\d{1,2})/)
    if (!m) return null
    return `${year}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`
  }
  return null
}

function parseBuyIn(raw) {
  if (raw == null) return null
  const s = String(raw).replace(/[^0-9.]/g, '')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n) : null
}

function parseMoney(raw) {
  // Same as parseBuyIn for now — kept separate so the intent is obvious.
  return parseBuyIn(raw)
}

function parseTimeOfDay(cell) {
  // LR cells are stored as Excel time-only Date objects pinned to 1899-12-30.
  // We want HH:MM in 24h format.
  if (!cell) return null
  const v = cell.value
  if (v == null) return null
  if (Object.prototype.toString.call(v) === '[object Date]') {
    const h = v.getUTCHours()
    const m = v.getUTCMinutes()
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  if (typeof v === 'string') {
    const m = v.match(/^(\d{1,2}):(\d{2})/)
    if (!m) return null
    return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`
  }
  return null
}

function normalizeRE(raw) {
  // Pass through the operator's published notation; just clean whitespace.
  // UL → Unlimited, otherwise keep "2", "1/fl", "1e/fl" as-is (the FAQ
  // explains the convention).
  if (raw == null) return null
  const s = String(raw).trim()
  if (!s) return null
  if (s.toUpperCase() === 'UL') return 'Unlimited'
  return s
}

function cellText(cell) {
  if (!cell) return ''
  const v = cell.value
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (v.richText) return v.richText.map(r => r.text).join('')
  if (v.text) return String(v.text)
  if (v.hyperlink && v.text) return String(v.text)
  return String(v)
}

function cellHyperlink(cell) {
  if (!cell || !cell.value) return null
  const v = cell.value
  if (typeof v === 'object' && v.hyperlink) return v.hyperlink
  // exceljs also exposes cell.hyperlink for some files
  if (cell.hyperlink) {
    return typeof cell.hyperlink === 'string' ? cell.hyperlink : cell.hyperlink.target || null
  }
  return null
}

function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenJaccard(a, b) {
  const ta = new Set(normalize(a).split(' ').filter(Boolean))
  const tb = new Set(normalize(b).split(' ').filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return inter / (ta.size + tb.size - inter)
}

async function loadCandidates() {
  // Pre-load all tournaments for the 2026 series into memory, keyed by
  // (series_id, date). Saves us hundreds of round-trip queries. Paginated
  // because Supabase's default row cap is 1000.
  const seriesIds = VENUE_BLOCKS.map(b => b.series_id)
  const PAGE = 1000
  const all = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('tournaments')
      .select('id, series_id, name, date, buy_in, structure_url, late_reg_end_time, guaranteed_prize, reentries_allowed, format')
      .in('series_id', seriesIds)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    all.push(...data)
    if (data.length < PAGE) break
  }
  const idx = new Map()
  for (const t of all) {
    const key = `${t.series_id}|${t.date}`
    const arr = idx.get(key) ?? []
    arr.push(t)
    idx.set(key, arr)
  }
  console.log(`Loaded ${all.length} tournaments across ${seriesIds.length} series`)
  return idx
}

function pickBestMatch(candidates, name, buyIn) {
  if (!candidates || candidates.length === 0) return null
  let best = null
  let bestScore = -1
  for (const t of candidates) {
    let score = 0
    if (buyIn != null && t.buy_in === buyIn) score += 0.5
    else if (buyIn != null && t.buy_in != null) {
      const diff = Math.abs(t.buy_in - buyIn)
      if (diff <= 100) score += 0.25 // within $100
    }
    score += tokenJaccard(t.name, name) * 0.6
    if (score > bestScore) {
      bestScore = score
      best = t
    }
  }
  // Require some minimum confidence so we don't slap a Bounty URL onto the
  // Main Event by accident.
  return bestScore >= 0.35 ? { match: best, score: bestScore } : null
}

async function run() {
  await downloadXlsx()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(LOCAL_XLSX)
  const ws = wb.worksheets[0]
  const xlsxBuf = fs.readFileSync(LOCAL_XLSX)
  const fullUrlByRef = await extractFullHyperlinkMap(xlsxBuf)
  console.log(`Workbook sheets: ${wb.worksheets.map(w => w.name).join(', ')}`)
  console.log(`Using sheet: ${ws.name} (${ws.rowCount} rows)`)
  console.log(`Cells with hyperlinks (including #page anchors): ${fullUrlByRef.size}`)

  const candidatesByKey = await loadCandidates()
  const pending = []
  const urlReuse = new Map()
  const stats = {
    rowsWalked: 0,
    hyperlinksFound: 0,
    matched: 0,
    unmatched: 0,
    skippedMonolithic: 0,
  }
  const unmatchedSample = []
  const MONOLITHIC_THRESHOLD = 30

  // Date in col 1 carries forward — track the last seen date.
  let currentDate = null
  const DATA_START_ROW = 8

  for (let r = DATA_START_ROW; r <= ws.rowCount; r++) {
    stats.rowsWalked++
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
          id: matchResult.match.id,
          current: matchResult.match,
          new: {
            structure_url: hyperlink,
            late_reg_end_time: lateRegEnd,
            reentries_allowed: re,
            guaranteed_prize: guarantee,
          },
          _debug: {
            venue: block.label,
            sheet_name: eventName,
            db_name: matchResult.match.name,
            date: currentDate,
            buy_in: buyIn,
            score: matchResult.score.toFixed(2),
          },
        })
      } else {
        stats.unmatched++
        if (unmatchedSample.length < 15) {
          unmatchedSample.push(`${block.label} ${currentDate} $${buyIn ?? '?'} ${eventName}`)
        }
      }
    }
  }

  // Build update set. Per-field rules:
  //   structure_url      → write if non-monolithic and differs from current
  //   late_reg_end_time  → fill only when our row is missing it
  //   reentries_allowed  → always write when sheet has a value (new field)
  //   guaranteed_prize   → fill only when our row is null/zero
  const updates = []
  for (const p of pending) {
    const patch = {}
    const url = p.new.structure_url
    if (url) {
      if ((urlReuse.get(url) ?? 0) > MONOLITHIC_THRESHOLD) {
        stats.skippedMonolithic++
      } else if (p.current.structure_url !== url) {
        patch.structure_url = url
      }
    }
    if (p.new.late_reg_end_time && !p.current.late_reg_end_time) {
      patch.late_reg_end_time = p.new.late_reg_end_time
    }
    if (p.new.reentries_allowed && p.current.reentries_allowed !== p.new.reentries_allowed) {
      patch.reentries_allowed = p.new.reentries_allowed
    }
    // If we're about to set re-entries to a non-freezeout value and the
    // existing format is "Freezeout" (a common stale value from our original
    // PokerAtlas scrape), correct format to "Re-entry" so the two fields
    // don't contradict each other on the UI.
    const effectiveRE = patch.reentries_allowed ?? p.current.reentries_allowed
    if (
      effectiveRE &&
      effectiveRE !== 'Freezeout' &&
      effectiveRE !== '0' &&
      p.current.format === 'Freezeout'
    ) {
      patch.format = 'Re-entry'
    }
    if (p.new.guaranteed_prize != null && (p.current.guaranteed_prize == null || p.current.guaranteed_prize === 0)) {
      patch.guaranteed_prize = p.new.guaranteed_prize
    }
    if (Object.keys(patch).length > 0) {
      updates.push({ id: p.id, patch, _debug: p._debug })
    }
  }

  console.log('\n=== Walk complete ===')
  console.log(`Rows walked:        ${stats.rowsWalked}`)
  console.log(`Hyperlinks found:   ${stats.hyperlinksFound}`)
  console.log(`Matched:            ${stats.matched}`)
  console.log(`Unmatched:          ${stats.unmatched}`)
  console.log(`Skipped (master):   ${stats.skippedMonolithic}`)
  console.log(`Updates to write:   ${updates.length}`)
  if (unmatchedSample.length > 0) {
    console.log('\nUnmatched sample (first 15):')
    for (const s of unmatchedSample) console.log(`  - ${s}`)
  }

  if (DRY_RUN) {
    console.log('\n--dry-run — not writing.')
    if (updates.length > 0) {
      console.log('\nFirst 8 patches:')
      for (const u of updates.slice(0, 8)) {
        const fields = Object.keys(u.patch).join(', ')
        console.log(`  ${u._debug.venue} ${u._debug.date} $${u._debug.buy_in}  [${fields}]`)
        console.log(`    sheet: ${u._debug.sheet_name}`)
        console.log(`    db:    ${u._debug.db_name}`)
        console.log(`    patch: ${JSON.stringify(u.patch)}`)
      }
    }
    return
  }

  if (updates.length === 0) {
    console.log('\nNothing to write.')
    return
  }

  console.log(`\nWriting ${updates.length} updates…`)
  const batchSize = 100
  let written = 0
  for (let i = 0; i < updates.length; i += batchSize) {
    const batch = updates.slice(i, i + batchSize)
    // Issue per-row UPDATEs since the values differ. Upsert with these rows
    // would write nulls for unspecified columns.
    for (const u of batch) {
      const { error } = await supabase
        .from('tournaments')
        .update(u.patch)
        .eq('id', u.id)
      if (error) {
        console.error(`  Failed to update ${u.id}: ${error.message}`)
      } else {
        written++
      }
    }
    console.log(`  ${Math.min(i + batchSize, updates.length)}/${updates.length}`)
  }
  console.log(`\nDone. ${written}/${updates.length} updates written.`)
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
