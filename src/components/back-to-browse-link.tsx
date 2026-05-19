'use client'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useState } from 'react'

const STORAGE_KEY = 'lastBrowseUrl'

/**
 * "Back to Browse" link that restores whatever filters were active on the
 * user's last /browse visit. The browse page writes its current URL to
 * sessionStorage on every filter change; this link reads it on mount.
 *
 * Falls back to plain /browse when there's no saved state (direct deep
 * links to a tournament page, fresh session, etc).
 */
export function BackToBrowseLink() {
  const [href, setHref] = useState('/browse')

  useEffect(() => {
    if (typeof window === 'undefined') return
    const saved = sessionStorage.getItem(STORAGE_KEY)
    if (saved && saved.startsWith('/browse')) setHref(saved)
  }, [])

  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
    >
      <ArrowLeft className="size-4" />
      Browse
    </Link>
  )
}
