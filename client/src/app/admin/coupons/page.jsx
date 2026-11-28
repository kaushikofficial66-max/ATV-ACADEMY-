'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { get, post, put, patch, del } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Badge, Button, Field, Input, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui';
import Modal from '@/components/ui/Modal';
import ResourceList from '@/components/data/ResourceList';
import { useApiMutation } from '@/hooks/useApiMutation';
import { storeName, useStoreCommerce } from '@/features/commerce/useStoreCommerce';
import { cn, formatDate, formatDateTime, formatPrice } from '@/lib/utils';
import { useConfirm } from '@/components/feedback/ConfirmProvider';

const KEY = ['admin', 'coupons'];
/** Dates are picked as India dates: a coupon starts at 00:00 and ends at 23:59 India time. */
const toDateInput = (d) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const startOfDay = (ymd) => (ymd ? `${ymd}T00:00:00+05:30` : null);
const endOfDay = (ymd) => (ymd ? `${ymd}T23:59:59+05:30` : null);

const GROUPS = [
  { key: 'course_ids', list: 'courses', label: 'Courses' },
  { key: 'store_plan_ids', list: 'store_plans', label: 'Store plans' },
  { key: 'master_class_ids', list: 'master_classes', label: 'Master classes' }
];
const appliesCount = (c) => GROUPS.reduce((n, g) => n + (c[g.key]?.length || 0), 0);

function StoreSync({ coupon, storeEnabled }) {
  if (!storeEnabled) return <span className="text-slate-400">-</span>;
  if (coupon.woocommerce_sync_error) {
    return (
      <span className="flex max-w-[14rem] items-start gap-1 text-xs text-red-700" title={coupon.woocommerce_sync_error}>
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="line-clamp-2">{coupon.woocommerce_sync_error}</span>
      </span>
    );
  }
  if (coupon.woocommerce_coupon_id) {
    return (
      <span className="flex items-center gap-1 text-xs text-green-700" title={`Last updated ${formatDateTime(coupon.woocommerce_synced_at)}`}>
        <CheckCircle2 className="size-3.5" aria-hidden /> On the store
      </span>
    );
  }
  return <span className="text-xs text-slate-500">Not on the store</span>;
}

/**
 * Coupons are made here. With the WooCommerce store connected, each one is created in WooCommerce as well and
 * kept in step: edits, disabling, start / end dates and deleting all reach the store.
 */
export default function AdminCouponsPage() {
  const ask = useConfirm();
  const [editing, setEditing] = useState(null);
  const store = useStoreCommerce();
  const toggle = useApiMutation((c) => patch(EP.admin.couponStatus(c.id), { status: c.status === 'active' ? 'inactive' : 'active' }), { invalidate: [KEY] });
  const remove = useApiMutation((id) => del(EP.admin.coupon(id)), { invalidate: [KEY] });
  const sync = useApiMutation((id) => post(EP.admin.couponSync(id)), { invalidate: [KEY] });

  return (
    <>
      <PageHeader
        title="Coupons"
        description={
          store.enabled
            ? `Coupons made here are added to ${storeName(store.storeUrl)} and kept in sync. Edit them here, not in WooCommerce.`
            : 'Discount codes for the LMS checkout.'
        }
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus className="size-4" aria-hidden /> New coupon
          </Button>
        }
      />
      <ResourceList
        queryKey={KEY}
        endpoint={EP.admin.coupons}
        dataKey="coupons"
        searchPlaceholder="Coupon code..."
        filters={[{ name: 'status', label: 'Status', options: ['active', 'inactive', 'expired'] }]}
        onRowClick={setEditing}
        columns={[
          {
            key: 'code',
            header: 'Code',
            render: (c) => (
              <div>
                <span className="font-mono font-medium">{c.code}</span>
                {c.description && <p className="line-clamp-1 text-xs text-slate-500">{c.description}</p>}
              </div>
            )
          },
          { key: 'discount', header: 'Discount', render: (c) => (c.discount_type === 'percentage' ? `${Number(c.discount_value)}%` : formatPrice(c.discount_value)) },
          {
            key: 'applies',
            header: 'Applies to',
            render: (c) => {
              const n = appliesCount(c);
              return n ? <Badge tone="blue">{n} item{n === 1 ? '' : 's'}</Badge> : <span className="text-slate-500">Everything</span>;
            }
          },
          {
            key: 'usage',
            header: 'Used',
            render: (c) => {
              const used = store.enabled && c.woocommerce_usage_count !== null && c.woocommerce_usage_count !== undefined ? c.woocommerce_usage_count : c.usage_count;
              return `${used}${c.usage_limit ? ` / ${c.usage_limit}` : ''}`;
            }
          },
          {
            key: 'dates',
            header: 'Valid',
            render: (c) => (
              <span className="text-xs">
                {formatDate(c.start_at)} – {formatDate(c.expires_at)}
              </span>
            )
          },
          { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
          ...(store.enabled ? [{ key: 'store', header: 'Store', render: (c) => <StoreSync coupon={c} storeEnabled={store.enabled} /> }] : []),
          {
            key: 'actions',
            header: '',
            render: (c) => (
              <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                {store.enabled && (
                  <Button size="sm" variant="ghost" title="Push to the store again (also refreshes how often it was used)" loading={sync.isPending && sync.variables === c.id} onClick={() => sync.mutate(c.id)}>
                    <RefreshCw className="size-3.5" aria-hidden /> Sync
                  </Button>
                )}
                {c.status !== 'expired' && (
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(c)}>
                    {c.status === 'active' ? 'Disable' : 'Enable'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () =>
                    (await ask({
                      title: 'Delete coupon?',
                      message: `Coupon ${c.code} will be deleted${c.woocommerce_coupon_id ? ' here and on the store' : ''}.`,
                      confirmLabel: 'Delete'
                    })) && remove.mutate(c.id)
                  }
                >
                  Delete
                </Button>
              </div>
            )
          }
        ]}
      />
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.id ? `Edit ${editing.code}` : 'New coupon'} size="lg">
        {editing && <CouponForm coupon={editing} storeEnabled={store.enabled} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

/** Tick the courses / store plans / master classes the coupon is for. Nothing ticked = everything. */
function AppliesToPicker({ value, onChange, storeEnabled }) {
  const [search, setSearch] = useState('');
  const targets = useQuery({ queryKey: ['admin', 'coupon-targets'], queryFn: () => get(EP.admin.couponTargets).then((r) => r.data) });
  const q = search.trim().toLowerCase();
  const total = GROUPS.reduce((n, g) => n + value[g.key].length, 0);

  const toggle = (key, id) => onChange({ ...value, [key]: value[key].includes(id) ? value[key].filter((x) => x !== id) : [...value[key], id] });

  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <p className="text-sm font-medium text-slate-900">Applies to</p>
        <span className="text-xs text-slate-500">{total ? `${total} selected` : 'Nothing selected: works on everything'}</span>
        {total > 0 && (
          <button type="button" className="text-xs text-brand-700 underline" onClick={() => onChange({ course_ids: [], store_plan_ids: [], master_class_ids: [] })}>
            Clear
          </button>
        )}
        <Input className="ml-auto h-8 w-full text-sm sm:w-56" placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search courses, plans and master classes" />
      </div>
      <div className="max-h-64 space-y-3 overflow-y-auto p-3">
        {targets.isPending && <p className="text-sm text-slate-500">Loading...</p>}
        {targets.isError && <p className="text-sm text-red-600">Could not load the list.</p>}
        {targets.data &&
          GROUPS.map((g) => {
            const rows = (targets.data[g.list] || []).filter((r) => !q || String(r.label).toLowerCase().includes(q));
            if (!rows.length) return null;
            return (
              <div key={g.key}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.label}</p>
                <ul className="space-y-0.5">
                  {rows.map((r) => {
                    const checked = value[g.key].includes(r.id);
                    const blocked = storeEnabled && !r.has_product && !checked;
                    return (
                      <li key={r.id}>
                        <label className={cn('flex items-center gap-2 rounded px-1.5 py-1 text-sm', blocked ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer hover:bg-slate-50')}>
                          <input type="checkbox" className="size-4 rounded border-slate-300" checked={checked} disabled={blocked} onChange={() => toggle(g.key, r.id)} />
                          <span className="min-w-0 flex-1 truncate">{r.label}</span>
                          {r.status && !['published', 'active'].includes(r.status) && <span className="text-xs text-slate-400">{r.status}</span>}
                          {storeEnabled && !r.has_product && <span className="text-xs text-amber-700">no store product</span>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
      </div>
    </div>
  );
}

function CouponForm({ coupon, storeEnabled, onDone }) {
  const [v, setV] = useState({
    code: coupon.code || '',
    description: coupon.description || '',
    discount_type: coupon.discount_type || 'percentage',
    discount_value: coupon.discount_value ?? '',
    minimum_order_amount: coupon.minimum_order_amount ?? '',
    maximum_discount: coupon.maximum_discount ?? '',
    usage_limit: coupon.usage_limit ?? '',
    usage_limit_per_user: coupon.usage_limit_per_user ?? '',
    individual_use: Boolean(coupon.individual_use),
    start_at: toDateInput(coupon.start_at),
    expires_at: toDateInput(coupon.expires_at),
    status: coupon.status === 'inactive' ? 'inactive' : 'active'
  });
  const [applies, setApplies] = useState({
    course_ids: coupon.course_ids || [],
    store_plan_ids: coupon.store_plan_ids || [],
    master_class_ids: coupon.master_class_ids || []
  });
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
  const today = useMemo(() => toDateInput(new Date()), []);

  const save = useApiMutation(
    () => {
      const body = Object.fromEntries(Object.entries(v).map(([k, val]) => [k, val === '' ? null : val]));
      body.start_at = startOfDay(v.start_at);
      body.expires_at = endOfDay(v.expires_at);
      if (!body.start_at) delete body.start_at;
      if (storeEnabled) delete body.maximum_discount; // WooCommerce has no maximum discount
      if (coupon.id) delete body.code;
      Object.assign(body, applies);
      return coupon.id ? put(EP.admin.coupon(coupon.id), body) : post(EP.admin.coupons, body);
    },
    { invalidate: [KEY], onSuccess: onDone }
  );

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {coupon.woocommerce_sync_error && (
        <p className="flex gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 sm:col-span-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> Store not updated: {coupon.woocommerce_sync_error}
        </p>
      )}
      <Field label="Code" htmlFor="cp_code" required hint={storeEnabled ? 'Letters, numbers, - and _. Students type it at checkout.' : undefined}>
        <Input id="cp_code" value={v.code} onChange={(e) => setV((s) => ({ ...s, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') }))} disabled={Boolean(coupon.id)} maxLength={50} required />
      </Field>
      <Field label="Type" htmlFor="cp_type">
        <Select id="cp_type" value={v.discount_type} onChange={set('discount_type')}>
          <option value="percentage">Percentage</option>
          <option value="fixed">Fixed amount (₹) off the order</option>
        </Select>
      </Field>
      <Field label={v.discount_type === 'percentage' ? 'Discount (%)' : 'Discount (₹)'} htmlFor="cp_value" required>
        <Input id="cp_value" type="number" min="0.01" max={v.discount_type === 'percentage' ? 100 : undefined} step="0.01" value={v.discount_value} onChange={set('discount_value')} required />
      </Field>
      <Field label="Status" htmlFor="cp_status">
        <Select id="cp_status" value={v.status} onChange={set('status')}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
      </Field>

      <div className="sm:col-span-2">
        <AppliesToPicker value={applies} onChange={setApplies} storeEnabled={storeEnabled} />
      </div>

      <Field label="Starts" htmlFor="cp_start" hint="Empty = today">
        <Input id="cp_start" type="date" value={v.start_at} onChange={set('start_at')} />
      </Field>
      <Field label="Ends (last day it works)" htmlFor="cp_end" required>
        <Input id="cp_end" type="date" value={v.expires_at} min={v.start_at || today} onChange={set('expires_at')} required />
      </Field>
      <Field label="Total uses" htmlFor="cp_limit" hint="Empty = unlimited">
        <Input id="cp_limit" type="number" min="1" value={v.usage_limit} onChange={set('usage_limit')} />
      </Field>
      <Field label="Uses per student" htmlFor="cp_per_user" hint="Empty = unlimited">
        <Input id="cp_per_user" type="number" min="1" value={v.usage_limit_per_user} onChange={set('usage_limit_per_user')} />
      </Field>
      <Field label="Minimum order (₹)" htmlFor="cp_min">
        <Input id="cp_min" type="number" min="0" value={v.minimum_order_amount} onChange={set('minimum_order_amount')} />
      </Field>
      {!storeEnabled && (
        <Field label="Maximum discount (₹)" htmlFor="cp_max">
          <Input id="cp_max" type="number" min="0" value={v.maximum_discount} onChange={set('maximum_discount')} />
        </Field>
      )}
      <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
        <input type="checkbox" className="size-4 rounded border-slate-300" checked={v.individual_use} onChange={(e) => setV((s) => ({ ...s, individual_use: e.target.checked }))} />
        Cannot be combined with other coupons
      </label>
      <Field label="Description (only admins see this)" htmlFor="cp_desc" className="sm:col-span-2">
        <Textarea id="cp_desc" rows={2} value={v.description} onChange={set('description')} maxLength={255} />
      </Field>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" loading={save.isPending}>
          {storeEnabled ? 'Save and update store' : 'Save coupon'}
        </Button>
        {storeEnabled && <p className="text-xs text-slate-500">Students use the code at checkout on the store.</p>}
      </div>
    </form>
  );
}
