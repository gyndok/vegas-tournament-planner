#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Pull tournament data from Kim Unger's wizardofviz site
 * (https://wizardofviz.github.io/summer_vegas_poker/), match each event to
 * a row in our DB, and update enrichment fields. The page embeds the full
 * dataset as `const EVENTS = [...]` inside the HTML — one curl + regex
 * extract gets the whole thing.
 *
 * Field write rules (designed to never stomp existing data):
 *   rake_pct        → always write when wizardofviz has a value (new field)
 *   structure_url   → overwrite only if wizardofviz's URL is more specific
 *                     than what we have (i.e. their URL is used by 1-2
 *                     events while ours is shared by more)
 *   table_size      → fill only when ours is NULL
 *
 * Re-running is safe: per-row UPDATEs, idempotent.
 *
 * Run with:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/backfill/backfill_wizardofviz.js [--dry-run]
 */

const path = require('path')
const fs = require('fs')
const { createClient } = require('@supabase/supabase-js')

const SOURCE_URL = 'https://wizardofviz.github.io/summer_vegas_poker/'
const LOCAL_HTML = path.join('/tmp', 'wizardofviz_events.html')
const DRY_RUN = process.argv.includes('--dry-run')

// Map wizardofviz "Location" → our series_id for 2026 summer.
const LOCATION_TO_SERIES_ID = {
  'Aria':                      'e34aa0d1-c363-4c4b-9f3a-15daa2631248',
  'Horseshoe/Paris (WSOP)':    'a0000000-0000-0000-0000-000000000001',
  'Venetian':                  '3242c882-8ca4-4a9e-a7f1-173e7db682a6',
  'South Point':               'b238d8ca-4f9f-492f-a994-463ce777cd9f',
  'Wynn':                      'e5c49d6b-ddff-4d5e-913f-25a951821e43',
  'Orleans':                   '57f39667-917c-4b54-a29c-f3b8d2a8f997',
  'Golden Nugget':             'e874eebf-abf5-481f-ae45-da66ff1d9457',
  'MGM':                       'e3d06b2a-fdce-49ef-a07e-d4d198eb2ec8',
  'Caesars Palace':            'b5273c5c-c1f1-479f-910e-45324e788c0a',
  // 'Horseshoe (Circuit)' belongs to the March WSOP Circuit; skip it for
  // the 2026 summer scope.
}

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}
const supabase = createClient(url, key, { auth: { persistSession: false } })

async function downloadHtml() {
  console.log(`Downloading ${SOURCE_URL}…`)
  const res = await fetch(SOURCE_URL)
  if (!res.ok) throw new Error(`Download failed: ${res.status}`)
  const text = await res.text()
  fs.writeFileSync(LOCAL_HTML, text)
  console.log(`Saved ${text.length} bytes`)
  return text
}

function parseEvents(html) {
  const m = html.match(/const EVENTS = (\[[\s\S]*?\]);/)
  if (!m) throw new Error('Could not find `const EVENTS` in HTML')
  return JSON.parse(m[1])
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

async function loadCandidates(seriesIds) {
  const PAGE = 1000
  const all = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('tournaments')
      .select('id, series_id, name, date, buy_in, rake_pct, structure_url, table_size, game_type')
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
    const k = `${t.series_id}|${t.date}`
    const arr = idx.get(k) ?? []
    arr.push(t)
    idx.set(k, arr)
  }
  console.log(`Loaded ${all.length} candidates`)
  return idx
}

// Family-level grouping so "NLH" / "No-Limit Hold'em" / "NLHE" all match,
// and "PLO Hi-Lo" doesn't get conflated with "PLO".
function gameKey(s) {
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
  if (u.includes('NLH') || u.includes('NLHE') || u.includes('NO-LIMIT HOLD') || u.includes('NO LIMIT HOLD') || u.includes('HOLD\'EM')) return 'NLH'
  return null // unknown — don't use for filtering
}

function pickBestMatch(candidates, name, buyIn, sourceGameKey) {
  if (!candidates || candidates.length === 0) return null
  let best = null
  let bestScore = -1
  for (const t of candidates) {
    // Hard filter: if both source and DB have an identifiable game family,
    // they must match. Prevents NLH events from latching onto PLO/Mixed rows
    // when only the buy-in matches.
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
  // Bumped from 0.35 → 0.45 since we have an extra game-family filter and
  // the wizardofviz event names are more verbose than ours (e.g. "--Restart--
  // $1,500 No-Limit Hold'Em Monster Stack - Day 4").
  return best && bestScore >= 0.45 ? { match: best, score: bestScore } : null
}

async function run() {
  const html = await downloadHtml()
  const events = parseEvents(html)
  console.log(`Parsed ${events.length} events from source`)

  const seriesIds = [...new Set(Object.values(LOCATION_TO_SERIES_ID))]
  const candidatesByKey = await loadCandidates(seriesIds)

  // First pass: count URL reuse so we know each URL's specificity.
  const urlReuse = new Map()
  for (const e of events) {
    const u = e['Structure Url']
    if (u && typeof u === 'string') urlReuse.set(u, (urlReuse.get(u) ?? 0) + 1)
  }

  const stats = {
    sourceEvents: events.length,
    inScope: 0,
    matched: 0,
    unmatched: 0,
    rakeWrites: 0,
    structureWrites: 0,
    tableSizeWrites: 0,
    skippedSeries: 0,
  }
  const updates = []

  for (const e of events) {
    const sid = LOCATION_TO_SERIES_ID[e.Location]
    if (!sid) {
      stats.skippedSeries++
      continue
    }
    stats.inScope++

    const date = String(e.DATE || '').slice(0, 10)
    if (!date) continue

    const buyIn = typeof e['Buy-in'] === 'number' ? e['Buy-in'] : null
    const name = String(e.Event || '')
    // Skip multi-day continuation rows. Our DB has one row per event; the
    // "--Restart-- … Day N" entries in wizardofviz are continuations of the
    // bracelet/championship rows we already cover, so trying to match them
    // just causes mis-matches against unrelated events with the same buy-in.
    if (name.includes('--Restart--') || /\bDay\s+[2-9]\b/i.test(name)) continue
    const sourceGameKey = gameKey(e.Game) || gameKey(name)
    const candidates = candidatesByKey.get(`${sid}|${date}`)
    const m = pickBestMatch(candidates, name, buyIn, sourceGameKey)
    if (!m) {
      stats.unmatched++
      continue
    }
    stats.matched++

    const patch = {}

    // rake_pct: always write when present and differs
    const rake = typeof e['Rake %'] === 'number' ? e['Rake %'] : null
    if (rake != null) {
      const current = m.match.rake_pct == null ? null : Number(m.match.rake_pct)
      if (current == null || Math.abs(current - rake) > 0.0005) {
        patch.rake_pct = Number(rake.toFixed(4))
        stats.rakeWrites++
      }
    }

    // structure_url: overwrite only if wizardofviz URL is more specific.
    // "More specific" means the new URL is shared by fewer events than the
    // current one. Treat reuse of 1-2 as "per-event"; 3+ as "grouped".
    const newUrl = typeof e['Structure Url'] === 'string' ? e['Structure Url'] : null
    if (newUrl) {
      const newReuse = urlReuse.get(newUrl) ?? 1
      const current = m.match.structure_url
      if (!current) {
        patch.structure_url = newUrl
        stats.structureWrites++
      } else if (current !== newUrl && newReuse <= 2) {
        // We have something but it might be a group/master URL — prefer the
        // per-event one if available.
        patch.structure_url = newUrl
        stats.structureWrites++
      }
    }

    // table_size: fill only when null
    const handed = typeof e.Handed === 'number' ? e.Handed : null
    if (handed != null && (m.match.table_size == null)) {
      patch.table_size = handed
      stats.tableSizeWrites++
    }

    if (Object.keys(patch).length > 0) {
      updates.push({ id: m.match.id, patch, _dbg: { v: e.Location, name, db: m.match.name, score: m.score.toFixed(2) } })
    }
  }

  console.log('\n=== Summary ===')
  for (const [k, v] of Object.entries(stats)) console.log(`  ${k}: ${v}`)
  console.log(`Updates to write: ${updates.length}`)

  if (DRY_RUN) {
    console.log('\n--dry-run — first 5 patches:')
    for (const u of updates.slice(0, 5)) {
      console.log(`  ${u._dbg.v} ${u._dbg.name.slice(0, 60)}  score=${u._dbg.score}`)
      console.log(`    db:    ${u._dbg.db.slice(0, 60)}`)
      console.log(`    patch: ${JSON.stringify(u.patch)}`)
    }
    return
  }

  if (updates.length === 0) {
    console.log('Nothing to write.')
    return
  }

  console.log(`Writing ${updates.length} updates…`)
  let written = 0
  for (const u of updates) {
    const { error } = await supabase.from('tournaments').update(u.patch).eq('id', u.id)
    if (error) console.error(`  Failed to update ${u.id}: ${error.message}`)
    else written++
    if (written % 100 === 0) console.log(`  ${written}/${updates.length}`)
  }
  console.log(`Done. ${written}/${updates.length} updates written.`)
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
