import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { formatBuyIn, formatTime, formatDate, getSeriesColor } from '@/lib/utils'

// ISR: tournament data is public and changes infrequently. Cache per URL for
// an hour so Googlebot and casual visitors hit a CDN cache instead of a fresh
// DB query each time. Schedules updated by the admin trigger a fresh render
// at most an hour later.
export const revalidate = 3600

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: string): boolean {
  return UUID_RE.test(value)
}
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Clock, DollarSign, Users, Layers, ExternalLink } from 'lucide-react'
import { AddToScheduleButton } from '@/components/add-to-schedule-button'
import { PoolCreateCta } from '@/components/pool-create-cta'
import { FavoriteButton } from '@/components/favorite-button'
import { SimilarTournaments } from '@/components/similar-tournaments'
import { AdUnit } from '@/components/ad-unit'
import { LateRegBadge } from '@/components/late-reg-badge'
import { JsonLd } from '@/components/json-ld'
import { tournamentEventJsonLd } from '@/lib/seo'
import { BackToBrowseLink } from '@/components/back-to-browse-link'
import { Tournament, Series } from '@/types'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const supabase = createAdminClient()
  const column = isUuid(id) ? 'id' : 'slug'
  const { data: t } = await supabase
    .from('tournaments')
    .select('id, slug, name, date, start_time, buy_in, guaranteed_prize, series:series_id(name, venue)')
    .eq(column, id)
    .maybeSingle<{
      id: string
      slug: string
      name: string
      date: string
      start_time: string
      buy_in: number | null
      guaranteed_prize: number | null
      series: { name?: string | null; venue?: string | null } | null
    }>()

  if (!t) return { title: 'Tournament not found' }

  const venue = t.series?.venue?.trim() || 'Las Vegas'
  const seriesName = t.series?.name?.trim() || ''
  const dateLabel = formatDate(t.date)
  const buyInLabel = t.buy_in != null ? formatBuyIn(t.buy_in) : 'TBD'
  const titlePieces = [t.name, venue, dateLabel].filter(Boolean)
  const title = titlePieces.join(' · ')
  const gtdLabel = t.guaranteed_prize
    ? ` ${formatBuyIn(t.guaranteed_prize)} guaranteed.`
    : ''
  const description =
    `${t.name} at ${venue} on ${dateLabel} at ${formatTime(t.start_time)}. ` +
    `Buy-in ${buyInLabel}.${gtdLabel}` +
    (seriesName ? ` Part of ${seriesName}.` : '') +
    ' Add to your NextRebuy schedule, log results, or run a Last Longer Pool with your crew.'

  // Canonical always points at the slug URL, even when the request came in
  // by UUID. The page itself redirects UUID requests, so this is mainly for
  // any first-render scrape that beats the redirect.
  const canonicalPath = `/tournament/${t.slug}`
  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title,
      description,
      url: canonicalPath,
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  }
}

interface TournamentWithSeries extends Omit<Tournament, 'series'> {
  series: Series | null
}

export default async function TournamentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = createAdminClient()
  const column = isUuid(id) ? 'id' : 'slug'

  const { data: tournament, error } = await supabase
    .from('tournaments')
    .select('*, series:series_id(*)')
    .eq(column, id)
    .single<TournamentWithSeries>()

  if (error || !tournament) {
    notFound()
  }

  // Canonicalize UUID requests to the slug URL. This is a 307 redirect under
  // Next.js's redirect() helper — fine for both browsers and search bots.
  if (column === 'id' && tournament.slug && tournament.slug !== id) {
    redirect(`/tournament/${tournament.slug}`)
  }

  const seriesName = tournament.series?.name || 'Unknown Series'
  const seriesColor = getSeriesColor(seriesName, tournament.series?.venue, tournament.name)
  const isWsop = `${seriesName} ${tournament.series?.venue || ''} ${tournament.name}`.toLowerCase().includes('wsop')

  return (
    <div className="max-w-3xl mx-auto px-4 md:px-6 py-6 space-y-6">
      <JsonLd
        data={tournamentEventJsonLd({
          id: tournament.id,
          slug: tournament.slug,
          name: tournament.name,
          date: tournament.date,
          start_time: tournament.start_time,
          buy_in: tournament.buy_in,
          guaranteed_prize: tournament.guaranteed_prize,
          series: tournament.series
            ? { name: tournament.series.name, venue: tournament.series.venue }
            : null,
        })}
      />
      {/* Back link — restores prior filter state if any */}
      <BackToBrowseLink />

      {/* Series badge */}
      <div className="flex items-center gap-3">
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${seriesColor.bg} ${seriesColor.text}`}
        >
          {seriesColor.label} #{tournament.event_number}
        </span>
        <FavoriteButton tournamentId={tournament.id} />
      </div>

      {/* Event name */}
      <h1 className="text-2xl md:text-3xl font-bold leading-tight">
        {tournament.name}
      </h1>

      {/* Key info cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {/* Date */}
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Clock className="size-3" />
              Date & Time
            </p>
            <p className="text-sm font-semibold">
              {formatDate(tournament.date)}
            </p>
            <p className="text-xs text-muted-foreground">
              {tournament.day_of_week} at {formatTime(tournament.start_time)}
            </p>
          </CardContent>
        </Card>

        {/* Buy-in */}
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <DollarSign className="size-3" />
              Buy-in
            </p>
            <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
              {formatBuyIn(tournament.buy_in)}
            </p>
          </CardContent>
        </Card>

        {/* Table Size */}
        <Card className="border-border bg-card">
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Users className="size-3" />
              Table Size
            </p>
            <p className="text-sm font-semibold">
              {tournament.table_size}-max
            </p>
          </CardContent>
        </Card>

        {/* Guarantee */}
        {tournament.guaranteed_prize && tournament.guaranteed_prize > 0 && (
          <Card className="border-border bg-card">
            <CardContent className="p-4 space-y-1">
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <Layers className="size-3" />
                Guarantee
              </p>
              <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                {formatBuyIn(tournament.guaranteed_prize)}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Game type, format, badges */}
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">{tournament.game_type}</Badge>
        <Badge variant="outline">{tournament.format}</Badge>
        {tournament.table_size !== 9 && (
          <Badge variant="outline">{tournament.table_size}-max</Badge>
        )}
      </div>

      {/* Tournament Details */}
      <Card className="border-border bg-card">
        <CardContent className="p-5 space-y-4">
          <h2 className="text-sm font-semibold text-foreground">Tournament Details</h2>
          <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-sm">
            {tournament.starting_stack && (
              <>
                <span className="text-muted-foreground">Starting Stack</span>
                <span className="font-medium">{tournament.starting_stack.toLocaleString()}</span>
              </>
            )}
            {tournament.blind_levels_minutes && (
              <>
                <span className="text-muted-foreground">Blind Levels</span>
                <span className="font-medium">{tournament.blind_levels_minutes} min</span>
              </>
            )}
            {tournament.late_reg_levels && (
              <>
                <span className="text-muted-foreground">Late Reg Levels</span>
                <span className="font-medium">{tournament.late_reg_levels} levels</span>
              </>
            )}
            {tournament.late_reg_end_time && (
              <>
                <span className="text-muted-foreground">Late Reg Ends</span>
                <span className="font-medium">{formatTime(tournament.late_reg_end_time)}</span>
              </>
            )}
            {tournament.estimated_duration_hours && (
              <>
                <span className="text-muted-foreground">Est. Duration</span>
                <span className="font-medium">{tournament.estimated_duration_hours} hours</span>
              </>
            )}
            {tournament.reentries_allowed && (
              <>
                <span className="text-muted-foreground">Re-entries</span>
                <span className="font-medium">{tournament.reentries_allowed}</span>
              </>
            )}
            {tournament.rake_pct != null && (
              <>
                <span className="text-muted-foreground">Rake</span>
                <span
                  className={`font-medium font-mono ${
                    tournament.rake_pct >= 0.151
                      ? 'text-red-600 dark:text-red-400'
                      : tournament.rake_pct < 0.10
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : ''
                  }`}
                  title={
                    tournament.rake_pct >= 0.151
                      ? 'High rake — over 15% of buy-in goes to the house'
                      : tournament.rake_pct < 0.10
                        ? 'Low rake — under 10%'
                        : undefined
                  }
                >
                  {(tournament.rake_pct * 100).toFixed(1)}%
                </span>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Late Registration Countdown */}
      <LateRegBadge tournament={tournament as Tournament} size="lg" showStatic={true} />

      {/* Per-event structure PDF (preferred) or WSOP-wide structures fallback */}
      {tournament.structure_url ? (
        <div className="space-y-1">
          <a
            href={tournament.structure_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-sm font-medium text-amber-600 dark:text-amber-400 hover:underline"
          >
            <ExternalLink className="size-4" />
            View Official Structure (PDF)
          </a>
          <p className="text-[11px] text-muted-foreground">
            Structure & rake data curated by{' '}
            <a
              href="https://x.com/SpaceyFCB"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              @SpaceyFCB
            </a>
            {' & '}
            <a
              href="https://x.com/WizardOfViz"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              @WizardOfViz
            </a>
          </p>
        </div>
      ) : isWsop ? (
        <a
          href="https://wsop.gg-global-cdn.com/wsop/5c0762b2-a033-4bf5-8725-735e3a61c42d.pdf"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm font-medium text-amber-600 dark:text-amber-400 hover:underline"
        >
          <ExternalLink className="size-4" />
          View WSOP Structure Sheets (PDF)
        </a>
      ) : null}

      {/* Flight info */}
      {tournament.is_flight && tournament.flight_label && (
        <Card className="border-border bg-card">
          <CardContent className="p-5 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Flight Information</h2>
            <p className="text-sm text-muted-foreground">
              This is <span className="font-medium text-foreground">Flight {tournament.flight_label}</span>
              {tournament.parent_event_number && (
                <> of Event #{tournament.parent_event_number}</>
              )}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Notes */}
      {tournament.notes && (
        <Card className="border-border bg-card">
          <CardContent className="p-5 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Notes</h2>
            <p className="text-sm text-muted-foreground">{tournament.notes}</p>
          </CardContent>
        </Card>
      )}

      {/* Venue info */}
      {tournament.series?.venue && (
        <Card className="border-border bg-card">
          <CardContent className="p-5 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Venue</h2>
            <p className="text-sm text-muted-foreground">{tournament.series.venue}</p>
          </CardContent>
        </Card>
      )}

      {/* Add to Schedule button */}
      <div className="flex flex-wrap items-center gap-2">
        <AddToScheduleButton tournamentId={tournament.id} tournamentFormat={tournament.format} />
        <PoolCreateCta
          tournamentId={tournament.id}
          defaultName={`${tournament.name} Last Longer`}
        />
      </div>

      {/* Contextual ad — appears between actions and similar tournaments */}
      <AdUnit slot="9431137307" size="responsive" channel="tournament_detail" />

      {/* Similar Tournaments */}
      <SimilarTournaments
        tournament={{
          id: tournament.id,
          date: tournament.date,
          buy_in: tournament.buy_in,
          game_type: tournament.game_type,
          event_number: tournament.event_number,
          series_id: tournament.series_id,
        }}
      />
    </div>
  )
}
