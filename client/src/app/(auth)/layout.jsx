import { BookOpen, PlayCircle, ShieldCheck } from 'lucide-react';
import Logo from '@/components/layout/Logo';
import { SITE_NAME } from '@/lib/config';

export const metadata = { robots: { index: false, follow: false } };

const POINTS = [
  { icon: PlayCircle, title: 'Learn at your pace', text: 'Recorded lessons and live classes, all in one place.' },
  { icon: BookOpen, title: 'Track your progress', text: 'Pick up exactly where you left off on any device.' },
  { icon: ShieldCheck, title: 'Certificates', text: 'Complete your course and download your certificate.' }
];

/** Rangoli-style rings (decorative), echoing the brand creatives. */
function Rings({ className }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="1 7" strokeLinecap="round" />
      <circle cx="100" cy="100" r="78" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.6" />
      <circle cx="100" cy="100" r="60" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 6" strokeLinecap="round" opacity="0.8" />
    </svg>
  );
}

/** Login / password screens: brand panel on the left (desktop), form card on the right. */
export default function AuthLayout({ children }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="bg-hero relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between">
        {/* saffron corner swooshes + diya glow + rangoli rings */}
        <span className="swoosh -right-24 -top-28 h-56 w-80 rotate-[-28deg] opacity-90" aria-hidden />
        <span className="swoosh -bottom-24 -left-32 h-64 w-96 rotate-[32deg] opacity-90" aria-hidden />
        <div className="bg-diya-glow pointer-events-none absolute -bottom-16 right-10 size-80 opacity-70" aria-hidden />
        <Rings className="pointer-events-none absolute -bottom-10 right-16 size-72 text-white/15" />

        <Logo imgClassName="h-11" tone="light" className="relative" />

        <div className="relative max-w-md">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-accent-200 ring-1 ring-inset ring-white/15">
            <span className="size-1.5 rounded-full bg-accent-400 shadow-[0_0_8px_rgb(253_96_17/0.9)]" aria-hidden />
            {SITE_NAME}
          </p>
          <h2 className="text-4xl font-bold leading-tight tracking-tight xl:text-5xl">
            Welcome to your <span className="text-gold-gradient">learning portal</span>
          </h2>
          <p className="mt-4 text-lg text-brand-100/90">Everything for your course, right here.</p>
          <ul className="mt-10 space-y-6">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-accent-300 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
                  <p.icon className="size-5" aria-hidden />
                </span>
                <div>
                  <p className="font-semibold">{p.title}</p>
                  <p className="text-sm text-brand-100/80">{p.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-brand-200/80">&copy; {new Date().getFullYear()} {SITE_NAME}</p>
      </aside>

      <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-slate-50 px-4 py-8 sm:px-8 sm:py-10 lg:min-h-0">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(40rem_16rem_at_50%_0%,rgb(25_98_208/0.10),transparent)]" aria-hidden />
        <div className="relative mb-8 lg:hidden">
          <Logo imgClassName="h-12" />
        </div>
        <div className="relative w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xl shadow-brand-900/[0.07] sm:p-10">
          <span className="absolute inset-x-10 -top-px h-px bg-linear-to-r from-transparent via-accent-500 to-transparent" aria-hidden />
          {children}
        </div>
        <p className="relative mt-6 text-center text-xs text-slate-500">
          Having trouble? Write to us at{' '}
          <a href="mailto:support@antarikshtv.com" className="font-medium text-brand-700 hover:underline">
            support@antarikshtv.com
          </a>
        </p>
      </main>
    </div>
  );
}
