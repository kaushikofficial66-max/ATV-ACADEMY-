'use client';

import { forwardRef, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { cn, initials, assetUrl, humanize } from '@/lib/utils';
import { STATUS_TONE } from '@/config/constants';

const BUTTON_VARIANTS = {
  primary:
    'bg-linear-to-b from-brand-600 to-brand-700 text-white shadow-sm shadow-brand-900/25 hover:from-brand-700 hover:to-brand-800 hover:shadow-md hover:shadow-brand-900/20 focus-visible:ring-brand-500',
  // Saffron call-to-action (the "diya" moment): use sparingly, one per screen.
  accent:
    'bg-linear-to-b from-accent-600 to-accent-700 text-white shadow-sm shadow-accent-800/30 hover:from-accent-700 hover:to-accent-800 hover:shadow-md hover:shadow-accent-800/25 focus-visible:ring-accent-500',
  secondary:
    'bg-white text-slate-700 border border-slate-200 shadow-sm hover:border-brand-200 hover:bg-brand-50/60 hover:text-brand-800 focus-visible:ring-brand-500',
  danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700 focus-visible:ring-red-500',
  ghost: 'text-slate-600 hover:bg-brand-50/70 hover:text-brand-800 focus-visible:ring-brand-500',
  link: 'text-brand-700 hover:text-brand-800 hover:underline px-0 py-0'
};
const BUTTON_SIZES = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-base' };

/** Button; renders a Next.js <Link> when `href` is given. */
export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, disabled, href, className, children, ...props },
  ref
) {
  const classes = cn(
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[color,background-color,border-color,box-shadow,transform] duration-150 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-60 disabled:pointer-events-none',
    BUTTON_VARIANTS[variant],
    variant !== 'link' && BUTTON_SIZES[size],
    className
  );
  if (href) {
    return (
      <Link href={href} className={classes} {...props}>
        {children}
      </Link>
    );
  }
  return (
    <button ref={ref} className={classes} disabled={disabled || loading} {...props}>
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

const fieldBase =
  'w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-xs transition-[border-color,box-shadow] placeholder:text-slate-400 hover:border-slate-400 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:bg-slate-100';

export const Input = forwardRef(function Input({ className, invalid, type, ...props }, ref) {
  const [shown, setShown] = useState(false);
  if (type !== 'password') {
    return <input ref={ref} type={type} className={cn(fieldBase, 'h-10', invalid && 'border-red-500', className)} {...props} />;
  }
  // Password / secret fields get an eye button to show or hide what is typed.
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      <input ref={ref} type={shown ? 'text' : 'password'} className={cn(fieldBase, 'h-10 pr-10', invalid && 'border-red-500', className)} {...props} />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        disabled={props.disabled}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-slate-400 hover:text-slate-700 focus-visible:text-brand-700 focus-visible:outline-none disabled:pointer-events-none"
        aria-label={shown ? 'Hide' : 'Show'}
        aria-pressed={shown}
        title={shown ? 'Hide' : 'Show'}
      >
        <Icon className="size-4" aria-hidden />
      </button>
    </div>
  );
});

export const Textarea = forwardRef(function Textarea({ className, invalid, rows = 4, ...props }, ref) {
  return <textarea ref={ref} rows={rows} className={cn(fieldBase, 'py-2', invalid && 'border-red-500', className)} {...props} />;
});

export const Select = forwardRef(function Select({ className, invalid, children, ...props }, ref) {
  return (
    <select ref={ref} className={cn(fieldBase, 'h-10', invalid && 'border-red-500', className)} {...props}>
      {children}
    </select>
  );
});

/** Label + control + error/hint. */
export function Field({ label, htmlFor, error, hint, required, className, children }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700">
          {label}
          {required && <span className="text-red-500"> *</span>}
        </label>
      )}
      {children}
      {error ? <p className="text-xs text-red-600">{error}</p> : hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function Card({ className, children, ...props }) {
  return (
    <div className={cn('rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgb(2_38_103/0.04),0_4px_12px_-4px_rgb(2_38_103/0.08)]', className)} {...props}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, action, className }) {
  return (
    <div className={cn('flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:gap-4 sm:px-5 sm:py-4', className)}>
      <div>
        <h3 className="font-semibold text-slate-900">{title}</h3>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

const TONES = {
  green: 'bg-green-50 text-green-700 ring-green-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  blue: 'bg-brand-50 text-brand-700 ring-brand-600/20',
  accent: 'bg-accent-50 text-accent-700 ring-accent-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  gray: 'bg-slate-50 text-slate-600 ring-slate-500/20'
};

export function Badge({ tone = 'gray', className, children }) {
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>{children}</span>;
}

/** Badge coloured by an API status value (e.g. "pending_approval"). */
export function StatusBadge({ status, label }) {
  return <Badge tone={STATUS_TONE[status] || 'gray'}>{label || humanize(status)}</Badge>;
}

export function Avatar({ user, src, size = 36, className }) {
  const url = assetUrl(src || user?.profile_image);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" width={size} height={size} className={cn('rounded-full object-cover', className)} style={{ width: size, height: size }} />
  ) : (
    <span
      className={cn('inline-flex items-center justify-center rounded-full bg-linear-to-br from-brand-500 to-brand-800 font-semibold text-white ring-2 ring-white', className)}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials(user)}
    </span>
  );
}

export function StatCard({ label, value, icon: Icon, hint, href }) {
  const body = (
    <Card className={cn('flex items-center gap-3 p-4 transition duration-200 sm:gap-4 sm:p-5', href && 'hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg hover:shadow-brand-900/5')}>
      {Icon && (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-brand-50 to-brand-100 text-brand-700 ring-1 ring-brand-100 sm:size-11">
          <Icon className="size-5" aria-hidden />
        </span>
      )}
      <div className="min-w-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="truncate text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{value}</p>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function ProgressBar({ value = 0, className }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={cn('h-2 w-full overflow-hidden rounded-full bg-slate-100', className)} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-linear-to-r from-accent-600 to-gold-400 transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * Simple data table.
 * columns: [{ key, header, render?: (row) => node, className? }]
 */
export function DataTable({ columns, rows = [], rowKey = 'id', empty = 'No records found.', onRowClick }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50/80">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn('px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row[rowKey]} className={cn('transition-colors hover:bg-brand-50/40', onRowClick && 'cursor-pointer')} onClick={onRowClick ? () => onRowClick(row) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-4 py-3 text-slate-700', c.className)}>
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Pagination for API `meta` ({ page, totalPages, total }). */
export function Pagination({ meta, onPageChange }) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
      <span className="text-slate-500">
        Page {meta.page} of {meta.totalPages} · {meta.total} total
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={meta.page <= 1} onClick={() => onPageChange(meta.page - 1)}>
          Previous
        </Button>
        <Button variant="secondary" size="sm" disabled={meta.page >= meta.totalPages} onClick={() => onPageChange(meta.page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

/** Title row at the top of a panel page. */
export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 whitespace-nowrap">{actions}</div>}
    </div>
  );
}

/** Circular progress (percentage in the middle), like the course-progress ring in the player. */
export function ProgressRing({ value = 0, size = 56, stroke = 5, className, label = true }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={cn('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-accent-100" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (pct / 100) * c}
          className="stroke-accent-500 transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      {label && <span className="absolute text-[11px] font-bold text-slate-800">{Math.round(pct)}%</span>}
    </div>
  );
}
