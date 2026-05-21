'use client'

import Link from 'next/link'
import { Tournament } from '@/types'
import { getSeriesColor, formatBuyIn, formatTime, formatDate } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { FavoriteButton } from '@/components/favorite-button'
import { QuickAddButton } from '@/components/quick-add-button'
import { LateRegBadge } from '@/components/late-reg-badge'

interface TournamentCardProps {
  tournament: Tournament
}

export function TournamentCard({ tournament }: TournamentCardProps) {
  const seriesName = tournament.series?.name || ''
  const seriesColor = getSeriesColor(seriesName, tournament.series?.venue, tournament.name)

  return (
    <Link href={`/tournament/${tournament.slug ?? tournament.id}`} className="block group">
      <Card className={`border-border bg-card py-0 gap-0 transition-colors hover:bg-accent group-focus-visible:ring-2 group-focus-visible:ring-primary border-l-4 ${seriesColor.border}`}>
        <CardContent className="p-4 space-y-3">
          {/* Top row: Series badge + Event number + Quick add */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${seriesColor.bg} ${seriesColor.text}`}
              >
                {seriesColor.label}
              </span>
              {tournament.event_category === 'bracelet' && (
                <span
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                  title="WSOP bracelet event"
                >
                  Bracelet
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-muted-foreground">
                #{tournament.event_number}
              </span>
              <FavoriteButton tournamentId={tournament.id} />
              <QuickAddButton tournamentId={tournament.id} />
            </div>
          </div>

          {/* Title */}
          <h3 className="font-semibold text-sm leading-snug line-clamp-2">
            {tournament.name}
          </h3>

          {/* Info row 1: Date + Day | Start time */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              {formatDate(tournament.date)} ({tournament.day_of_week})
            </span>
            <span className="text-border">|</span>
            <span>{formatTime(tournament.start_time)}</span>
          </div>

          {/* Info row 2: Buy-in | Game type | Format | Rake */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-foreground">
              {formatBuyIn(tournament.buy_in)}
            </span>
            <Badge variant="secondary" className="text-[11px] px-1.5 py-0">
              {tournament.game_type}
            </Badge>
            <Badge variant="outline" className="text-[11px] px-1.5 py-0">
              {tournament.format}
            </Badge>
            {tournament.rake_pct != null && (
              <span
                className={`inline-flex items-center rounded px-1.5 py-0 text-[11px] font-mono font-semibold ${
                  tournament.rake_pct >= 0.151
                    ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-400'
                    : tournament.rake_pct < 0.10
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                      : 'bg-muted text-muted-foreground'
                }`}
                title="Rake — house take as a percent of buy-in"
              >
                {(tournament.rake_pct * 100).toFixed(1)}% rake
              </span>
            )}
          </div>

          {/* Late registration countdown (today's tournaments only) */}
          <LateRegBadge tournament={tournament} size="sm" showStatic={false} />

          {/* Info row 3 (conditional): Table size | Guarantee | Flight */}
          {(tournament.table_size !== 9 ||
            (tournament.guaranteed_prize && tournament.guaranteed_prize > 0) ||
            (tournament.is_flight && tournament.flight_label)) && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
              {tournament.table_size !== 9 && (
                <span>{tournament.table_size}-max</span>
              )}
              {tournament.guaranteed_prize && tournament.guaranteed_prize > 0 && (
                <>
                  {tournament.table_size !== 9 && (
                    <span className="text-border">|</span>
                  )}
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    GTD {formatBuyIn(tournament.guaranteed_prize)}
                  </span>
                </>
              )}
              {tournament.is_flight && tournament.flight_label && (
                <>
                  <span className="text-border">|</span>
                  <span>Flight {tournament.flight_label}</span>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </Link>
  )
}
