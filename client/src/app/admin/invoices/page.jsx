'use client';

import { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import { AlertTriangle, Download, FileSpreadsheet, FileText, Info } from 'lucide-react';
import { get, downloadFile, getErrorMessage } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Button, Card, CardHeader, Field, Input, PageHeader, StatCard } from '@/components/ui';
import { QueryState } from '@/components/feedback/States';
import { cn, formatDateTime, fullName } from '@/lib/utils';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
const money = (n) => inr.format(Number(n || 0));

/** YYYY-MM-DD of a local date. */
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthRange = (y, m) => [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];

/** Ranges that match GST periods: GSTR-1 / 3B are monthly (or quarterly under QRMP); the financial year starts in April. */
const presets = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const q = Math.floor(m / 3) * 3; // calendar quarter start month (Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar line up with GST quarters)
  const fyStart = m >= 3 ? y : y - 1;
  return [
    { key: 'last-month', label: 'Last month', range: monthRange(y, m - 1) },
    { key: 'this-month', label: 'This month', range: [monthRange(y, m)[0], ymd(now)] },
    { key: 'last-quarter', label: 'Last quarter', range: [ymd(new Date(y, q - 3, 1)), ymd(new Date(y, q, 0))] },
    { key: 'this-quarter', label: 'This quarter', range: [ymd(new Date(y, q, 1)), ymd(now)] },
    { key: 'this-fy', label: `FY ${fyStart}-${String(fyStart + 1).slice(-2)}`, range: [`${fyStart}-04-01`, ymd(now)] },
    { key: 'last-fy', label: `FY ${fyStart - 1}-${String(fyStart).slice(-2)}`, range: [`${fyStart - 1}-04-01`, `${fyStart}-03-31`] }
  ];
};

/** Course and master class invoices have their own number series (ATV/2627/… and ATV/MC/2627/…). */
const TYPES = [
  { key: 'all', label: 'All invoices', file: '' },
  { key: 'course', label: 'Courses', file: '_courses' },
  { key: 'master_class', label: 'Master classes', file: '_master-classes' }
];

/** Error responses of a blob download arrive as a Blob: read the JSON message out of it. */
const downloadError = async (error) => {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const body = JSON.parse(await data.text());
      return body?.errors?.[0]?.message || body?.message || getErrorMessage(error);
    } catch {
      /* not JSON */
    }
  }
  return getErrorMessage(error);
};

function TaxRow({ label, t }) {
  return (
    <tr className="border-t border-slate-100">
      <td className="py-2 pr-4 text-slate-600">{label}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{t.count}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{money(t.taxable)}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{money(t.cgst)}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{money(t.sgst)}</td>
      <td className="py-2 pr-4 text-right tabular-nums">{money(t.igst)}</td>
      <td className="py-2 text-right font-medium tabular-nums">{money(t.total)}</td>
    </tr>
  );
}

/**
 * GST invoices for a date range (invoice date, India time): totals to check, then download every PDF with the
 * GSTR-1 sheets in one ZIP, or just the invoice register (CSV) for the accountant.
 */
export default function AdminInvoicesPage() {
  const options = presets();
  const [preset, setPreset] = useState('last-month');
  const [[from, to], setRange] = useState(options[0].range);
  const [type, setType] = useState('all');
  const [busy, setBusy] = useState('');
  const valid = Boolean(from && to && from <= to);
  const typeInfo = TYPES.find((t) => t.key === type) || TYPES[0];

  const query = useQuery({
    queryKey: ['admin', 'invoices', from, to, type],
    queryFn: () => get(EP.admin.invoiceSummary, { from, to, type }),
    enabled: valid,
    placeholderData: keepPreviousData
  });

  const download = async (format) => {
    setBusy(format);
    try {
      const qs = new URLSearchParams({ from, to, format, type }).toString();
      const stem = `${from}_to_${to}${typeInfo.file}`;
      await downloadFile(`${EP.admin.invoiceExport}?${qs}`, format === 'csv' ? `invoice-register_${stem}.csv` : `GST-invoices_${stem}.zip`);
    } catch (error) {
      toast.error(await downloadError(error));
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <PageHeader title="GST invoices" description="Download the invoices issued in a period, with the sheets you or your accountant need to file GSTR-1 and GSTR-3B." />

      <Card className="mb-5 p-4 sm:p-5">
        <div className="mb-4 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Invoices to show">
          {TYPES.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={type === t.key}
              onClick={() => setType(t.key)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition',
                type === t.key ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => {
                setPreset(o.key);
                setRange(o.range);
              }}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm transition',
                preset === o.key ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300'
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label="From" htmlFor="inv-from" className="sm:w-48">
            <Input id="inv-from" type="date" value={from} max={to || undefined} onChange={(e) => { setPreset(''); setRange([e.target.value, to]); }} />
          </Field>
          <Field label="To" htmlFor="inv-to" className="sm:w-48">
            <Input id="inv-to" type="date" value={to} min={from || undefined} onChange={(e) => { setPreset(''); setRange([from, e.target.value]); }} />
          </Field>
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            <Button variant="secondary" disabled={!valid || !!busy} loading={busy === 'csv'} onClick={() => download('csv')}>
              <FileSpreadsheet className="size-4" aria-hidden /> Register (CSV)
            </Button>
            <Button disabled={!valid || !!busy || !query.data?.data?.totals?.count} loading={busy === 'zip'} onClick={() => download('zip')}>
              <Download className="size-4" aria-hidden /> {type === 'all' ? 'All invoices' : typeInfo.label} + GST sheets (ZIP)
            </Button>
          </div>
        </div>
        {!valid && from && to && <p className="mt-2 text-sm text-red-600">The start date must be on or before the end date.</p>}
        <p className="mt-3 text-xs text-slate-500">
          Dates are invoice dates in India time, both days included.
          {type !== 'all' && ' Showing ' + typeInfo.label.toLowerCase() + ' only: to file GSTR-1 / GSTR-3B, use "All invoices", which has every sale.'}
        </p>
      </Card>

      {valid && (
        <QueryState query={query}>
          {({ data: s }) => (
            <div className="space-y-5">
              {!s.seller.gstin && (
                <div className="flex gap-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <p>
                    No GSTIN is set, so invoices print as a plain <b>Invoice</b>, not a <b>Tax Invoice</b>. Add it in{' '}
                    <Link href="/admin/settings" className="font-medium underline">Settings → Invoice</Link> before you file. It applies to invoices you download from now on.
                  </p>
                </div>
              )}
              {s.without_invoice.count > 0 && (
                <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <p className="flex gap-2 font-medium">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {s.without_invoice.count} paid order{s.without_invoice.count === 1 ? '' : 's'} in these dates {s.without_invoice.count === 1 ? 'has' : 'have'} no invoice
                  </p>
                  <p className="mt-1">These sales still count for GST. Check that invoices are switched on in Settings → Invoice and that the email settings work, then resync the order.</p>
                  <ul className="mt-2 space-y-1">
                    {s.without_invoice.orders.map((o) => (
                      <li key={o.id}>
                        <Link href={`/admin/orders/${o.id}`} className="font-mono text-xs underline">{o.order_number}</Link>{' '}
                        · {fullName(o.user)} · {money(o.total_amount)} · {formatDateTime(o.created_at)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Invoices" value={s.totals.count} icon={FileText} hint={s.cancelled ? `${s.cancelled} cancelled, not counted` : undefined} />
                <StatCard label="Sales incl. GST" value={money(s.totals.total)} />
                <StatCard label="Taxable value" value={money(s.totals.taxable)} />
                <StatCard label="GST collected" value={money(s.totals.tax)} hint={`${s.seller.rate}% · SAC ${s.seller.sac || '-'}`} />
              </div>

              <Card>
                <CardHeader title="GST split" description={`Seller state: ${s.seller.state || s.seller.state_code}. Buyers in that state pay CGST + SGST; buyers in other states pay IGST.`} />
                <div className="overflow-x-auto px-4 py-3 sm:px-5">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                        <th className="pb-2 pr-4 font-medium" />
                        <th className="pb-2 pr-4 text-right font-medium">Invoices</th>
                        <th className="pb-2 pr-4 text-right font-medium">Taxable</th>
                        <th className="pb-2 pr-4 text-right font-medium">CGST</th>
                        <th className="pb-2 pr-4 text-right font-medium">SGST</th>
                        <th className="pb-2 pr-4 text-right font-medium">IGST</th>
                        <th className="pb-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      <TaxRow label="Within state" t={s.intra_state} />
                      <TaxRow label="Other states" t={s.inter_state} />
                      <tr className="border-t-2 border-slate-200 font-semibold">
                        <td className="py-2 pr-4">Total</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{s.totals.count}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{money(s.totals.taxable)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{money(s.totals.cgst)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{money(s.totals.sgst)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{money(s.totals.igst)}</td>
                        <td className="py-2 text-right tabular-nums">{money(s.totals.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Invoice numbers issued" description="For GSTR-1 table 13 (documents issued)." />
                  <div className="space-y-2 px-4 pb-4 text-sm sm:px-5">
                    {!s.series.length && <p className="text-slate-500">No invoices in these dates.</p>}
                    {s.series.map((x) => (
                      <div key={x.series} className="rounded-lg border border-slate-100 p-3">
                        {x.invoice_for && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{x.invoice_for === 'Master class' ? 'Master classes' : 'Courses'}</p>}
                        <p className="font-mono text-xs">{x.from} → {x.to}</p>
                        <p className="mt-1 text-slate-600">{x.total} issued{x.cancelled ? `, ${x.cancelled} cancelled` : ''}</p>
                        {x.gaps.length > 0 && (
                          <p className="mt-1 text-amber-700">Missing numbers: <span className="font-mono text-xs">{x.gaps.slice(0, 20).join(', ')}{x.gaps.length > 20 ? ' …' : ''}</span></p>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
                <Card>
                  <CardHeader title="Refunds" description="A refund after the invoice needs a credit note in GSTR-1." />
                  <div className="px-4 pb-4 text-sm sm:px-5">
                    {!s.refunded.count ? (
                      <p className="text-slate-500">No refunded invoices in these dates.</p>
                    ) : (
                      <>
                        <p className="mb-2 text-slate-700">{s.refunded.count} refunded · {money(s.refunded.total)} incl. {money(s.refunded.tax)} GST</p>
                        <ul className="space-y-1">
                          {s.refunded.invoices.slice(0, 20).map((r) => (
                            <li key={r.invoice_number} className="font-mono text-xs">{r.invoice_number} · {r.order_number} · {money(r.total)}</li>
                          ))}
                        </ul>
                      </>
                    )}
                    {s.b2cl_count > 0 && <p className="mt-3 text-slate-700">{s.b2cl_count} invoice(s) are inter-state and above ₹1,00,000: they go in B2CL, listed separately in the ZIP.</p>}
                  </div>
                </Card>
              </div>

              <div className="flex gap-3 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-700">
                <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden />
                <p>
                  The ZIP has every invoice PDF, the invoice register, and the GSTR-1 sheets: B2CS (table 7), B2CL (table 5), HSN/SAC summary (table 12),
                  documents issued (table 13) and refunds. Each one is a CSV that opens in Excel.
                </p>
              </div>
            </div>
          )}
        </QueryState>
      )}
    </>
  );
}
