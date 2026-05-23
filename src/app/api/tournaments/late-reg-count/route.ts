/**
 * Lightweight count of tournaments where late reg is currently open
 * (Vegas time). Used by the /browse hero banner — refreshed by the
 * client every 60 seconds.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const now = new Date()
  const vegasDate = now.toLocaleDateString('en-CA', {
    timeZone: 'America/Los_Angeles',
  })
  const vegasTime = now.toLocaleTimeString('en-GB', {
    timeZone: 'America/Los_Angeles',
    hour12: false,
  })

  const { count, error } = await supabase
    .from('tournaments')
    .select('id', { count: 'exact', head: true })
    .eq('date', vegasDate)
    .lte('start_time', vegasTime)
    .gt('late_reg_end_time', vegasTime)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({
    count: count ?? 0,
    asOf: now.toISOString(),
  })
}
