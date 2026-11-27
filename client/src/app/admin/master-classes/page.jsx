'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import { ExternalLink, MessageSquare, Pencil, Play, Plus, Presentation, RefreshCw, Trash2, Users } from 'lucide-react';
import { get, post, del, upload, getErrorMessage } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Badge, Button, Card, Field, Input, PageHeader, Select, Textarea } from '@/components/ui';
import Modal from '@/components/ui/Modal';
import { EmptyState, QueryState } from '@/components/feedback/States';
import { Loader } from '@/components/feedback/Loader';
import { useApiMutation } from '@/hooks/useApiMutation';
import { useConfirm } from '@/components/feedback/ConfirmProvider';
import { assetUrl, formatPrice } from '@/lib/utils';

const KEY = ['admin', 'master-classes'];

/** Master class times are entered and shown in Indian Standard Time (UTC+5:30, no daylight saving). */
const IST_OFFSET_MS = 330 * 60 * 1000;
const toInputValue = (iso) => (iso ? new Date(new Date(iso).getTime() + IST_OFFSET_MS).toISOString().slice(0, 16) : '');
const fromInputValue = (local) => (local ? `${local}:00+05:30` : '');
const formatWhen = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) + ' IST' : '-';

const STATUS_TONE = { published: 'green', draft: 'amber', cancelled: 'red' };
const PLATFORM = { zoom: 'Zoom', webinar_gg: 'webinar.gg', manual: 'Own link' };
const MESSAGE_TONE = { sent: 'blue', delivered: 'green', read: 'green', failed: 'red', skipped: 'gray', queued: 'amber', sending: 'amber', cancelled: 'gray' };

const STORE_STATUS = { publish: ['green', 'Live in store'], draft: ['amber', 'Store draft'], pending: ['amber', 'Pending'], private: ['gray', 'Private'], trash: ['red', 'In trash'] };

export default function AdminMasterClassesPage() {
  const ask = useConfirm();
  const [editing, setEditing] = useState(null); // {} = new, { mc } = edit
  const [seatsFor, setSeatsFor] = useState(null);
  const [messagesFor, setMessagesFor] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const query = useQuery({ queryKey: KEY, queryFn: () => get(EP.admin.masterClasses).then((r) => r.data) });
  const storeReady = Boolean(query.data?.store_ready);
  const platforms = query.data?.platforms || {};

  const startClass = async (mc) => {
    const tab = window.open('', '_blank');
    try {
      const res = await get(EP.admin.masterClassHostLink(mc.id));
      if (tab) tab.location.href = res.data.url;
      if (res.data.provider === 'webinar_gg') toast.info('webinar.gg opened: sign in to your webinar.gg account there to host.');
    } catch (err) {
      tab?.close();
      toast.error(getErrorMessage(err));
    }
  };

  const sync = useApiMutation((id) => post(EP.admin.masterClassProduct(id)), { invalidate: [KEY] });
  const remove = useApiMutation((id) => del(EP.admin.masterClass(id)), { invalidate: [KEY] });

  return (
    <>
      <PageHeader
        title="Master classes"
        description="One-off paid live events. Each one is listed on the Antariksh TV website and sold through its own WooCommerce product, created automatically when you save."
        actions={
          <Button className="whitespace-nowrap" onClick={() => setEditing({})}>
            <Plus className="size-4" aria-hidden /> New master class
          </Button>
        }
      />

      <QueryState query={query} loading={<Loader />}>
        {({ master_classes }) => (
          <div className="space-y-4">
            {!storeReady && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
                WooCommerce is not connected, so store products can&apos;t be created yet. Add the REST API keys in{' '}
                <Link href="/admin/settings" className="font-medium underline">
                  Settings &rarr; WooCommerce
                </Link>
                .
              </p>
            )}

            {!master_classes.length ? (
              <Card className="p-6">
                <EmptyState icon={Presentation} title="No master classes yet" description="Create one with a title, image, date, time, price and content." action={<Button onClick={() => setEditing({})}>New master class</Button>} />
              </Card>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
                {master_classes.map((mc) => {
                  const [tone, label] = mc.woocommerce_product_id ? STORE_STATUS[mc.woocommerce_product_status] || ['gray', mc.woocommerce_product_status || 'Linked'] : ['gray', 'Not in store'];
                  return (
                    <Card key={mc.id} className="flex flex-col overflow-hidden">
                      {mc.image_url ? (
                        <img src={assetUrl(mc.image_url)} alt="" className="h-40 w-full object-cover" />
                      ) : (
                        <div className="flex h-40 items-center justify-center bg-slate-100 text-slate-400">
                          <Presentation className="size-8" aria-hidden />
                        </div>
                      )}
                      <div className="flex flex-1 flex-col gap-3 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <h2 className="min-w-0 text-lg font-semibold text-slate-900">{mc.title}</h2>
                          <Badge tone={STATUS_TONE[mc.status] || 'gray'}>{mc.status}</Badge>
                        </div>
                        <p className="text-sm text-slate-600">{formatWhen(mc.start_at)}</p>
                        <p className="text-lg font-bold text-slate-900">
                          {formatPrice(mc.discount_price ?? mc.price)}
                          {mc.discount_price !== null && <span className="ml-2 text-sm font-normal text-slate-400 line-through">{formatPrice(mc.price)}</span>}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge tone={tone}>{label}</Badge>
                          <button type="button" onClick={() => setSeatsFor(mc)} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900">
                            <Users className="size-3.5" aria-hidden /> {mc.registrations_count}
                            {mc.capacity ? ` / ${mc.capacity}` : ''} registered
                          </button>
                        </div>
                        <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <Badge tone={mc.meeting_provider === 'manual' ? 'gray' : 'blue'}>
                            {PLATFORM[mc.meeting_provider] || 'Own link'}
                            {mc.meeting_provider === 'zoom' ? ` ${mc.meeting_type}` : ''}
                          </Badge>
                          {mc.meeting_provider === 'manual' && !mc.join_url && <span className="text-amber-700">No join link yet</span>}
                          <span>
                            Reminders: {[mc.remind_day_before && '1 day before', mc.remind_before_start && `${mc.remind_minutes} min before`].filter(Boolean).join(', ') || 'off'}
                          </span>
                        </p>
                        {mc.meeting_error && <p className="text-xs text-red-600">{mc.meeting_error}</p>}
                        {mc.woocommerce_sync_error && <p className="text-xs text-red-600">{mc.woocommerce_sync_error}</p>}

                        <div className="mt-auto flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                          <Button size="sm" variant="secondary" onClick={() => setEditing({ mc })}>
                            <Pencil className="size-3.5" aria-hidden /> Edit
                          </Button>
                          {mc.status !== 'cancelled' && (mc.meeting_id || mc.join_url) && (
                            <Button size="sm" variant="secondary" title="Open the class as host" onClick={() => startClass(mc)}>
                              <Play className="size-3.5" aria-hidden /> Start
                            </Button>
                          )}
                          <Button size="sm" variant="secondary" title="Email and WhatsApp messages to buyers" onClick={() => setMessagesFor(mc)}>
                            <MessageSquare className="size-3.5" aria-hidden /> Messages
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busyId === mc.id}
                            disabled={!storeReady}
                            title="Send the latest details to the store product"
                            onClick={() => {
                              setBusyId(mc.id);
                              sync.mutate(mc.id, { onSettled: () => setBusyId(null) });
                            }}
                          >
                            <RefreshCw className="size-3.5" aria-hidden /> Sync store
                          </Button>
                          {mc.woocommerce_product_url && (
                            <a href={mc.woocommerce_product_url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-white">
                              Product <ExternalLink className="size-3.5" aria-hidden />
                            </a>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () =>
                              (await ask({
                                title: 'Delete this master class?',
                                message: `"${mc.title}" will be removed and its store product moved to the store's trash. Classes with registrations can't be deleted - cancel them instead.`,
                                confirmLabel: 'Delete'
                              })) && remove.mutate(mc.id)
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden /> Delete
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </QueryState>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.mc ? `Edit ${editing.mc.title}` : 'New master class'} size="lg">
        {editing && <MasterClassForm key={editing.mc?.id ?? 'new'} mc={editing.mc} platforms={platforms} onDone={() => setEditing(null)} />}
      </Modal>

      <Modal open={Boolean(messagesFor)} onClose={() => setMessagesFor(null)} title={messagesFor ? `Messages - ${messagesFor.title}` : ''} size="xl">
        {messagesFor && <Messages mc={messagesFor} />}
      </Modal>

      <Modal open={Boolean(seatsFor)} onClose={() => setSeatsFor(null)} title={seatsFor ? `Registrations - ${seatsFor.title}` : ''} size="lg">
        {seatsFor && <Registrations id={seatsFor.id} />}
      </Modal>
    </>
  );
}

function Registrations({ id }) {
  const q = useQuery({ queryKey: [...KEY, id, 'registrations'], queryFn: () => get(EP.admin.masterClassRegistrations(id)).then((r) => r.data.registrations) });
  if (q.isPending) return <Loader />;
  if (q.isError) return <p className="text-sm text-red-600">Could not load registrations.</p>;
  if (!q.data.length) return <p className="text-sm text-slate-500">Nobody has registered yet.</p>;
  return (
    <div className="divide-y divide-slate-100 text-sm">
      {q.data.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <p className="truncate font-medium text-slate-900">{r.name || r.email}</p>
            <p className="truncate text-xs text-slate-500">
              {r.email}
              {r.phone ? ` · ${r.phone}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-700">{formatPrice(r.amount_paid)}</span>
            <Badge tone={r.status === 'registered' ? 'green' : 'gray'}>{r.status}</Badge>
          </div>
        </div>
      ))}
    </div>
  );
}

const EVENTS = [
  ['mc_confirmed', 'Seat confirmation (with join link)'],
  ['mc_day_before', '1-day reminder'],
  ['mc_starting', 'Starting soon (with join link)']
];

/** Every email / WhatsApp message to this class's buyers, and "send again". */
function Messages({ mc }) {
  const key = [...KEY, mc.id, 'messages'];
  const q = useQuery({ queryKey: key, queryFn: () => get(EP.admin.masterClassMessages(mc.id)).then((r) => r.data), refetchInterval: 10000 });
  const [event, setEvent] = useState('mc_starting');
  const send = useApiMutation((body) => post(EP.admin.masterClassMessages(mc.id), body), { invalidate: [key] });
  if (q.isPending) return <Loader />;
  if (q.isError) return <p className="text-sm text-red-600">{getErrorMessage(q.error)}</p>;
  const { rounds, seats, channels } = q.data;
  return (
    <div className="space-y-5 text-sm">
      {!channels.length && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
          No message channel is ready. Set up Email and / or WhatsApp in Settings (and keep them on in Settings &rarr; Messaging).
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
        <Field label="Send again now" htmlFor="mc_event" className="min-w-56 flex-1">
          <Select id="mc_event" value={event} onChange={(e) => setEvent(e.target.value)}>
            {EVENTS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Button loading={send.isPending} disabled={!channels.length || !seats.some((x) => x.status === 'registered')} onClick={() => send.mutate({ event })}>
          Send to all buyers
        </Button>
        <Link href={`/admin/communications?audience_type=master_class&audience_id=${mc.id}`} className="inline-flex h-10 items-center rounded-lg px-3 font-medium text-brand-700 hover:underline">
          Write a custom message
        </Link>
      </div>

      {rounds.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold text-slate-900">Sent so far</h3>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {rounds.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="font-medium text-slate-800">{r.label}</span>
                <span className="text-slate-500">
                  {formatWhen(r.at)} · {r.channels.replace(',', ' + ')} · {r.sent}/{r.total} sent{r.failed ? `, ${r.failed} failed` : ''}
                  {r.skipped ? `, ${r.skipped} skipped` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="mb-2 font-semibold text-slate-900">Per buyer</h3>
        {!seats.length ? (
          <p className="text-slate-500">Nobody has registered yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {seats.map((seat) => (
              <div key={seat.id} className="space-y-1.5 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 truncate">
                    <span className="font-medium text-slate-900">{seat.name || seat.email}</span>{' '}
                    <span className="text-xs text-slate-500">
                      {seat.email}
                      {seat.phone ? ` · ${seat.phone}` : ' · no phone'}
                    </span>
                  </p>
                  {seat.status === 'registered' ? (
                    <Button size="sm" variant="ghost" disabled={!channels.length || send.isPending} onClick={() => send.mutate({ event, registration_id: seat.id })}>
                      Send &quot;{EVENTS.find(([k]) => k === event)?.[1]}&quot;
                    </Button>
                  ) : (
                    <Badge>{seat.status}</Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {seat.messages.length ? (
                    seat.messages.map((msg) => (
                      <span key={msg.id} title={msg.error || formatWhen(msg.at)}>
                        <Badge tone={MESSAGE_TONE[msg.status] || 'gray'}>
                          {msg.label} · {msg.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}: {msg.status}
                        </Badge>
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">No messages yet</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MasterClassForm({ mc, platforms = {}, onDone }) {
  const defaultProvider = [platforms.default_provider, 'zoom', 'webinar_gg'].find((x) => x && x !== 'manual' && platforms[x]) || 'manual';
  const [v, setV] = useState({
    title: mc?.title ?? '',
    short_description: mc?.short_description ?? '',
    content: mc?.content ?? '',
    start_at: toInputValue(mc?.start_at),
    end_at: toInputValue(mc?.end_at),
    price: mc?.price ?? '',
    discount_price: mc?.discount_price ?? '',
    capacity: mc?.capacity ?? '',
    join_url: mc?.meeting_provider === 'manual' || !mc ? mc?.join_url ?? '' : '',
    meeting_provider: mc?.meeting_provider ?? defaultProvider,
    meeting_type: mc?.meeting_type ?? 'webinar',
    remind_day_before: mc ? Boolean(mc.remind_day_before) : true,
    remind_before_start: mc ? Boolean(mc.remind_before_start) : true,
    remind_minutes: mc?.remind_minutes ?? 15,
    status: mc?.status ?? 'draft'
  });
  const manual = v.meeting_provider === 'manual';
  const [image, setImage] = useState(null);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));

  const save = useApiMutation(
    () => {
      const fd = new FormData();
      Object.entries(v).forEach(([k, val]) => {
        if (k === 'join_url' && !manual) return; // the room's link comes from Zoom / webinar.gg
        fd.append(k, k === 'start_at' || k === 'end_at' ? fromInputValue(val) : val ?? '');
      });
      fd.append('timezone', 'Asia/Kolkata');
      if (image) fd.append('image', image);
      return mc ? upload(EP.admin.masterClass(mc.id), fd, { method: 'put' }) : upload(EP.admin.masterClasses, fd);
    },
    { invalidate: [KEY], onSuccess: onDone }
  );

  const canSave = v.title.trim() && v.start_at && v.price !== '' && Number(v.price) >= 0;

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Title" htmlFor="mc_title" required className="sm:col-span-2">
        <Input id="mc_title" value={v.title} onChange={set('title')} required maxLength={255} />
      </Field>
      <Field label="Short description" htmlFor="mc_short" hint="One or two lines, shown on the card and the store product." className="sm:col-span-2">
        <Input id="mc_short" value={v.short_description} onChange={set('short_description')} maxLength={500} />
      </Field>
      <Field label="Starts (IST)" htmlFor="mc_start" required>
        <Input id="mc_start" type="datetime-local" value={v.start_at} onChange={set('start_at')} required />
      </Field>
      <Field label="Ends (IST)" htmlFor="mc_end" hint="Optional.">
        <Input id="mc_end" type="datetime-local" value={v.end_at} onChange={set('end_at')} />
      </Field>
      <Field label="Price (₹)" htmlFor="mc_price" required hint="Sent to the store product.">
        <Input id="mc_price" type="number" min="0" step="0.01" value={v.price} onChange={set('price')} required />
      </Field>
      <Field label="Sale price (₹)" htmlFor="mc_sale" hint="Optional. Must be lower than the price.">
        <Input id="mc_sale" type="number" min="0" step="0.01" value={v.discount_price} onChange={set('discount_price')} />
      </Field>
      <Field label="Image" htmlFor="mc_image" hint={mc?.image_url ? 'Choose a file only to replace the current image.' : 'Shown on the website and the store product.'} className="sm:col-span-2">
        <Input id="mc_image" type="file" accept="image/*" className="pt-2" onChange={(e) => setImage(e.target.files?.[0] || null)} />
      </Field>
      <Field label="Content" htmlFor="mc_content" hint="Full description shown on the website. HTML is allowed (headings, lists, links)." className="sm:col-span-2">
        <Textarea id="mc_content" rows={8} value={v.content} onChange={set('content')} />
      </Field>
      <Field
        label="Platform"
        htmlFor="mc_provider"
        hint={manual ? 'Paste the link of a meeting you created yourself.' : `The ${PLATFORM[v.meeting_provider]} room is created when you save. Buyers get a personal join link, never the room link.`}
      >
        <Select id="mc_provider" value={v.meeting_provider} onChange={set('meeting_provider')}>
          <option value="webinar_gg" disabled={!platforms.webinar_gg && mc?.meeting_provider !== 'webinar_gg'}>
            webinar.gg{platforms.webinar_gg ? '' : ' (not set up)'}
          </option>
          <option value="zoom" disabled={!platforms.zoom && mc?.meeting_provider !== 'zoom'}>
            Zoom{platforms.zoom ? '' : ' (not set up)'}
          </option>
          <option value="manual">Own link</option>
        </Select>
      </Field>
      {v.meeting_provider === 'zoom' ? (
        <Field label="Zoom type" htmlFor="mc_type" hint="Zoom webinars need the Zoom Webinar add-on.">
          <Select id="mc_type" value={v.meeting_type} onChange={set('meeting_type')}>
            <option value="webinar">Webinar (host presents)</option>
            <option value="meeting">Meeting (everyone can talk)</option>
          </Select>
        </Field>
      ) : manual ? (
        <Field label="Join link" htmlFor="mc_join" hint="Optional now; buyers get a personal link that opens it.">
          <Input id="mc_join" type="url" value={v.join_url} onChange={set('join_url')} placeholder="https://..." />
        </Field>
      ) : (
        <div className="hidden sm:block" />
      )}
      <Field label="Seats (optional)" htmlFor="mc_cap" hint="Leave empty for unlimited.">
        <Input id="mc_cap" type="number" min="1" step="1" value={v.capacity} onChange={set('capacity')} />
      </Field>
      <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 sm:col-span-2">
        <legend className="px-1 text-sm font-medium text-slate-800">Automatic email + WhatsApp to buyers</legend>
        <p className="text-xs text-slate-500">The seat confirmation (with the personal join link) always goes out right after payment.</p>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-brand-700" checked={v.remind_day_before} onChange={(e) => setV((x) => ({ ...x, remind_day_before: e.target.checked }))} />
          Reminder 1 day before
        </label>
        <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-brand-700" checked={v.remind_before_start} onChange={(e) => setV((x) => ({ ...x, remind_before_start: e.target.checked }))} />
          Join link
          <Input
            aria-label="Minutes before the start"
            type="number"
            min="1"
            max="720"
            className="h-8 w-20"
            value={v.remind_minutes}
            onChange={set('remind_minutes')}
            disabled={!v.remind_before_start}
          />
          minutes before the start
        </label>
      </fieldset>
      <Field label="Status" htmlFor="mc_status" hint="Only Published classes appear on the website and are purchasable." className="sm:col-span-2">
        <Select id="mc_status" value={v.status} onChange={set('status')}>
          <option value="draft">Draft</option>
          <option value="published">Published</option>
          <option value="cancelled">Cancelled</option>
        </Select>
      </Field>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" loading={save.isPending} disabled={!canSave}>
          {mc ? 'Save master class' : 'Create master class'}
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
