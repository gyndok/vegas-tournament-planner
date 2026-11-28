export interface Series {
  id: string
  name: string
  venue: string
  start_date: string
  end_date: string
  website_url: string | null
  is_featured: boolean
  created_at: string
}

export interface Tournament {
  id: string
  slug: string
  series_id: string
  event_number: number
  name: string
  date: string
  day_of_week: string
  start_time: string
  buy_in: number
  game_type: string
  format: string
  table_size: number
  starting_stack: number | null
  blind_levels_minutes: number | null
  late_reg_levels: number | null
  late_reg_end_time: string | null
  guaranteed_prize: number | null
  is_flight: boolean
  flight_label: string | null
  parent_event_number: number | null
  estimated_duration_hours: number | null
  notes: string | null
  event_category: 'bracelet' | 'side' | null
  structure_url: string | null
  reentries_allowed: string | null
  rake_pct: number | null
  created_at: string
  series?: Series
}

export interface UserPreferences {
  id: string
  user_id: string
  buy_in_min: number | null
  buy_in_max: number | null
  preferred_games: string[]
  preferred_formats: string[]
  preferred_start_time_earliest: string | null
  preferred_start_time_latest: string | null
  preferred_table_size: number[]
  avoid_turbos: boolean
  trip_start: string | null
  trip_end: string | null
  trip_budget: number | null
  share_token: string | null
  share_enabled: boolean
  created_at: string
  updated_at: string
}

export interface UserScheduleEntry {
  id: string
  user_id: string
  tournament_id: string
  entry_number: number
  priority: 'target' | 'backup' | 'maybe'
  notes: string | null
  created_at: string
  tournament?: Tournament
}

export interface TournamentResult {
  id: string
  user_id: string
  schedule_entry_id: string
  result_amount: number
  finish_position: number | null
  notes: string | null
  created_at: string
}

export interface CustomTournament {
  id: string
  created_by: string
  status: 'draft' | 'pending' | 'approved' | 'rejected'
  is_public: boolean
  approved_tournament_id: string | null

  name: string
  date: string
  day_of_week: string
  start_time: string
  buy_in: number
  game_type: string
  format: string
  table_size: number
  venue_name: string
  guaranteed_prize: number | null
  notes: string | null
  created_at: string
}

export interface TournamentFilters {
  dateFrom?: string
  dateTo?: string
  seriesIds?: string[]
  casinos?: string[]
  buyInMin?: number
  buyInMax?: number
  gameTypes?: string[]
  formats?: string[]
  tableSizes?: number[]
  eventCategories?: ('bracelet' | 'side')[]
  startTimeFrom?: string    // e.g. "10:00"
  startTimeTo?: string      // e.g. "20:00"
  startingStackMin?: number
  blindLevelsMinutesMin?: number
  avoidTurbos?: boolean
  hasGuarantee?: boolean
  guaranteeMin?: number
  guaranteeMax?: number
  rakeMaxPct?: number       // e.g. 0.15 for "no more than 15% rake"
  lateRegOpen?: boolean     // currently running with late reg still open (Vegas time)
  sortBy?: 'date' | 'buy_in_asc' | 'buy_in_desc' | 'guarantee_desc'
  limit?: number
  cursor?: string  // base64-encoded cursor for pagination
}

export interface PaginatedTournamentsResponse {
  data: Tournament[]
  nextCursor: string | null
  totalCount: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  tournaments?: Tournament[]
  timestamp: Date
}

export const SERIES_COLORS: Record<string, { bg: string; text: string; label: string; dot: string; border: string }> = {
  WSOP: { bg: 'bg-amber-100 dark:bg-amber-500/20', text: 'text-amber-700 dark:text-amber-400', label: 'WSOP', dot: 'bg-amber-500', border: 'border-l-amber-500' },
  Venetian: { bg: 'bg-red-100 dark:bg-red-500/20', text: 'text-red-700 dark:text-red-400', label: 'Venetian', dot: 'bg-red-500', border: 'border-l-red-500' },
  Wynn: { bg: 'bg-emerald-100 dark:bg-emerald-500/20', text: 'text-emerald-700 dark:text-emerald-400', label: 'Wynn', dot: 'bg-emerald-500', border: 'border-l-emerald-500' },
  Aria: { bg: 'bg-blue-100 dark:bg-blue-500/20', text: 'text-blue-700 dark:text-blue-400', label: 'Aria', dot: 'bg-blue-500', border: 'border-l-blue-500' },
  'Golden Nugget': { bg: 'bg-orange-100 dark:bg-orange-500/20', text: 'text-orange-700 dark:text-orange-400', label: 'Golden Nugget', dot: 'bg-orange-500', border: 'border-l-orange-500' },
  MGM: { bg: 'bg-purple-100 dark:bg-purple-500/20', text: 'text-purple-700 dark:text-purple-400', label: 'MGM Grand', dot: 'bg-purple-500', border: 'border-l-purple-500' },
  Orleans: { bg: 'bg-cyan-100 dark:bg-cyan-500/20', text: 'text-cyan-700 dark:text-cyan-400', label: 'Orleans', dot: 'bg-cyan-500', border: 'border-l-cyan-500' },
  Southpoint: { bg: 'bg-pink-100 dark:bg-pink-500/20', text: 'text-pink-700 dark:text-pink-400', label: 'South Point', dot: 'bg-pink-500', border: 'border-l-pink-500' },
  Caesar: { bg: 'bg-violet-100 dark:bg-violet-500/20', text: 'text-violet-700 dark:text-violet-400', label: 'Caesars Palace', dot: 'bg-violet-500', border: 'border-l-violet-500' },
  Chainsaw: { bg: 'bg-violet-100 dark:bg-violet-500/20', text: 'text-violet-700 dark:text-violet-400', label: 'Chainsaw', dot: 'bg-violet-500', border: 'border-l-violet-500' },
  // Keep Horseshoe after WSOP: WSOP series are held at Horseshoe and should keep the WSOP color.
  Horseshoe: { bg: 'bg-lime-100 dark:bg-lime-500/20', text: 'text-lime-700 dark:text-lime-400', label: 'Horseshoe', dot: 'bg-lime-500', border: 'border-l-lime-500' },
  Mandalay: { bg: 'bg-fuchsia-100 dark:bg-fuchsia-500/20', text: 'text-fuchsia-700 dark:text-fuchsia-400', label: 'Mandalay Bay', dot: 'bg-fuchsia-500', border: 'border-l-fuchsia-500' },
  default: { bg: 'bg-gray-100 dark:bg-gray-500/20', text: 'text-gray-700 dark:text-gray-400', label: 'Other', dot: 'bg-gray-400', border: 'border-l-gray-400' },
}

// ---------------------------------------------------------------------
// Last Longer Pools
// ---------------------------------------------------------------------

export type PoolStatus = 'draft' | 'open' | 'locked' | 'live' | 'ended' | 'cancelled'
export type PoolType = 'official' | 'home_game'
export type MultiFlightOutRule = 'first_flight' | 'last_flight'
export type PoolMemberStatus = 'alive' | 'busted' | 'no_show'
export type PoolAuditAction =
  | 'joined' | 'verified' | 'unverified' | 'busted' | 'unbusted' | 'no_show'
  | 'pool_locked' | 'pool_started' | 'pool_ended' | 'pool_cancelled'
  | 'winner_declared'

export interface Pool {
  id: string
  organizer_id: string | null
  tournament_id: string | null
  custom_tournament_id: string | null
  pool_type: PoolType
  name: string
  status: PoolStatus
  reentries_keep_alive: boolean
  start_after_reentry_period: boolean
  multiflight_out_rule: MultiFlightOutRule
  invite_token: string
  winner_member_id: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
}

export interface PoolMember {
  id: string
  pool_id: string
  user_id: string | null
  display_name: string | null
  verified: boolean
  status: PoolMemberStatus
  busted_at: string | null
  current_chips: number | null
  joined_at: string
  // resolved fields (server-side joined)
  resolved_display_name?: string
  bust_order?: number | null
}

export interface PoolAuditEntry {
  id: string
  pool_id: string
  member_id: string | null
  actor_id: string | null
  action: PoolAuditAction
  metadata: Record<string, unknown>
  created_at: string
}

export interface PoolDetail extends Pool {
  tournament?: Tournament | null
  custom_tournament?: CustomTournament | null
  members: PoolMember[]
  alive_count: number
  total_count: number
  is_organizer: boolean
}
