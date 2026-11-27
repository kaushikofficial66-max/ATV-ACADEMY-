'use client';

import { useState } from 'react';
import Link from 'next/link';
import { LOGO_URL, SITE_NAME } from '@/lib/config';
import { cn } from '@/lib/utils';

/**
 * Brand logo (image) with a text fallback if the image cannot be loaded.
 * `tone="light"` renders the (black) logo in white for the blue / navy backgrounds.
 */
export default function Logo({ href = '/login', className, imgClassName = 'h-10', showName = false, tone = 'dark' }) {
  const [broken, setBroken] = useState(false);
  const light = tone === 'light';
  return (
    <Link href={href} className={cn('inline-flex items-center gap-2.5', className)} aria-label={SITE_NAME}>
      {!broken && LOGO_URL ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={LOGO_URL} alt={SITE_NAME} className={cn('w-auto', light && 'brightness-0 invert', imgClassName)} onError={() => setBroken(true)} />
      ) : (
        <span className="flex size-9 items-center justify-center rounded-lg bg-linear-to-br from-accent-500 to-accent-700 text-sm font-bold text-white shadow-sm shadow-accent-900/30">AV</span>
      )}
      {(showName || broken) && <span className={cn('text-lg font-bold tracking-tight', light ? 'text-white' : 'text-slate-900')}>{SITE_NAME}</span>}
    </Link>
  );
}
