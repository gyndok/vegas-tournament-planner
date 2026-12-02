# NextRebuy — Vegas Tournament Planner

> **Season Update (Summer 2026):** The WSOP and summer tournament series have concluded. This site will not be actively updated until the next tournament season. Check back in spring 2027 for updated schedules and new features!

A web app for browsing, filtering, and planning your Las Vegas poker tournament schedule. Covers all major summer series including WSOP, Venetian DeepStack, Wynn, Aria, and more.

**Live site:** [nextrebuy.com](https://nextrebuy.com)

## Features

- Browse and filter 500+ tournaments across 6 major Las Vegas poker series
- Personal schedule builder with conflict detection
- Favorite tournaments and get reminders
- Late registration countdown timers
- Daily schedule view with color-coded series
- Mobile-friendly responsive design
- Dark mode support

## Tech Stack

- **Framework:** Next.js 16 (App Router, React 19)
- **Database:** Supabase (PostgreSQL + Auth)
- **Styling:** Tailwind CSS 4, shadcn/ui
- **Deployment:** Vercel
- **Scraping:** Firecrawl (PokerAtlas data)

## Getting Started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the app.

## Environment Variables

Copy `.env.example` to `.env.local` and fill in:

- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service role key (server-side only)
- `FIRECRAWL_API_KEY` — Firecrawl API key for scraping
- `CRON_SECRET` — Secret for cron job authentication

## License

Private project. All rights reserved.
