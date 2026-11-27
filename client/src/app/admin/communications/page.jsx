'use client';

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle, Search } from 'lucide-react';
import { get, post, getErrorMessage } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui';
import Modal from '@/components/ui/Modal';
import ResourceList from '@/components/data/ResourceList';
import { Loader } from '@/components/feedback/Loader';
import { useApiMutation } from '@/hooks/useApiMutation';
import { cn, formatDateTime, fullName, humanize } from '@/lib/utils';

const KEY = ['admin', 'messages'];
const OLD_KEY = ['admin', 'communications'];

/** Times are entered in Indian Standard Time (UTC+5:30). */
const fromInputValue = (local) => (local ? `${local}:00+05:30` : '');

const AUDIENCES = [
  ['course', 'Course students'],
  ['store_plan', 'Store plan buyers'],
  ['master_class', 'Master class buyers'],
  ['all_students', 'All students']
];

const EVENT_LABELS = {
  mc_confirmed: 'Master class: seat confirmed',
  mc_day_before: 'Master class: 1 day before',
  mc_starting: 'Master class: starting soon',
  mc_rescheduled: 'Master class: new time',
  mc_cancelled: 'Master class: cancelled',
  lc_day_before: 'Live class: 1 day before',
  lc_starting: 'Live class: starting soon',
  lc_rescheduled: 'Live class: new time',
  lc_cancelled: 'Live class: cancelled'
};
const CAMPAIGN_TONE = { sent: 'green', partial: 'amber', failed: 'red', sending: 'blue', scheduled: 'amber', cancelled: 'gray' };
const DELIVERY_TONE = { sent: 'blue', delivered: 'green', read: 'green', failed: 'red', skipped: 'gray', queued: 'amber', sending: 'amber', cancelled: 'gray' };

/** Email / WhatsApp messages to students, automatic reminder history and in-app announcements. */
export default function AdminCommunicationsPage() {
  return (
    <Suspense>
      <Communications />
    </Suspense>
  );
}

function Communications() {
  const [openId, setOpenId] = useState(null);
  return (
    <>
      <PageHeader title="Communications" description="Email and WhatsApp messages to students, automatic class reminders, and in-app announcements" />
      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Composer />
        </div>
        <AnnouncementForm />
      </div>

      <h2 className="mb-3 text-lg font-semibold text-slate-900">Sent messages</h2>
      <ResourceList
        queryKey={KEY}
        endpoint={EP.admin.messages}
        dataKey="campaigns"
        searchPlaceholder="Search subject or audience..."
        filters={[
          { name: 'kind', label: 'Type', options: [{ value: 'broadcast', label: 'Admin messages' }, { value: 'automatic', label: 'Automatic reminders' }] },
          { name: 'status', label: 'Status', options: ['scheduled', 'sending', 'sent', 'partial', 'failed', 'cancelled'] }
        ]}
        onRowClick={(c) => setOpenId(c.id)}
        empty="No messages yet."
        columns={[
          { key: 'when', header: 'When', render: (c) => formatDateTime(c.scheduled_at) },
          {
            key: 'what',
            header: 'Message',
            render: (c) => (
              <span className="line-clamp-2 max-w-md">
                {c.kind === 'automatic' ? <span className="text-slate-500">{EVENT_LABELS[c.event] || humanize(c.event)}</span> : c.subject || c.message || c.whatsapp_template}
              </span>
            )
          },
          { key: 'audience', header: 'To', render: (c) => <span className="line-clamp-2 max-w-xs">{c.audience_label || humanize(c.audience_type)}</span> },
          { key: 'channels', header: 'Channel', render: (c) => <Channels value={c.channels} /> },
          {
            key: 'progress',
            header: 'Delivered',
            render: (c) => (
              <span className="whitespace-nowrap text-sm">
                {c.sent_count}/{c.total_count}
                {c.failed_count ? <span className="text-red-600"> · {c.failed_count} failed</span> : null}
              </span>
            )
          },
          { key: 'status', header: 'Status', render: (c) => <Badge tone={CAMPAIGN_TONE[c.status] || 'gray'}>{humanize(c.status)}</Badge> }
        ]}
      />

      <details className="mt-8">
        <summary className="cursor-pointer text-sm font-medium text-slate-600">Earlier messages (before this version)</summary>
        <div className="mt-3">
          <ResourceList
            queryKey={OLD_KEY}
            endpoint={EP.admin.communications}
            dataKey="communications"
            searchPlaceholder="Search messages..."
            columns={[
              { key: 'channel', header: 'Channel', render: (c) => humanize(c.channel) },
              { key: 'recipient', header: 'To', render: (c) => (c.recipient ? fullName(c.recipient) : humanize(c.recipient_type)) },
              { key: 'subject', header: 'Message', render: (c) => <span className="line-clamp-2 max-w-md">{c.subject || c.message}</span> },
              { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
              { key: 'created_at', header: 'Date', render: (c) => formatDateTime(c.sent_at || c.created_at) }
            ]}
          />
        </div>
      </details>

      <Modal open={Boolean(openId)} onClose={() => setOpenId(null)} title="Message report" size="xl">
        {openId && <Report id={openId} />}
      </Modal>
    </>
  );
}

function Channels({ value }) {
  const list = String(value || '').split(',');
  return (
    <span className="inline-flex gap-1.5 text-slate-500">
      {list.includes('email') && <Mail className="size-4" aria-label="Email" />}
      {list.includes('whatsapp') && <MessageCircle className="size-4 text-green-600" aria-label="WhatsApp" />}
    </span>
  );
}

/* ------------------------------------------------------------------ composer */

function Composer() {
  const params = useSearchParams();
  const blank = {
    audience_type: params.get('audience_type') || 'course',
    audience_id: params.get('audience_id') || '',
    selection: 'all',
    email: true,
    whatsapp: false,
    subject: '',
    message: '',
    wa_mode: 'template',
    whatsapp_template: '',
    whatsapp_language: '',
    whatsapp_params: [],
    when: 'now',
    scheduled_at: '',
    test_phone: ''
  };
  const [v, setV] = useState(blank);
  const [picked, setPicked] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const options = useQuery({ queryKey: [...KEY, 'options'], queryFn: () => get(EP.admin.messageOptions).then((r) => r.data) });
  const needsId = v.audience_type !== 'all_students';
  const audience = useQuery({
    queryKey: [...KEY, 'audience', v.audience_type, v.audience_id],
    queryFn: () => get(EP.admin.messageAudience, { audience_type: v.audience_type, audience_id: v.audience_id || undefined }).then((r) => r.data),
    enabled: !needsId || Boolean(v.audience_id)
  });
  const templates = useQuery({
    queryKey: [...KEY, 'templates'],
    queryFn: () => get(EP.admin.messageTemplates).then((r) => r.data.templates),
    enabled: Boolean(v.whatsapp && v.wa_mode === 'template' && options.data?.channels?.whatsapp),
    retry: false,
    staleTime: 5 * 60 * 1000
  });
  const template = templates.data?.find((t) => `${t.name}|${t.language}` === `${v.whatsapp_template}|${v.whatsapp_language}`);

  const contacts = useMemo(() => audience.data?.contacts || [], [audience.data]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? contacts.filter((c) => [c.name, c.email, c.phone].some((x) => String(x || '').toLowerCase().includes(q))) : contacts;
  }, [contacts, filter]);
  const chosen = v.selection === 'all' ? contacts : contacts.filter((c) => picked.has(c.key));
  const channels = [v.email && 'email', v.whatsapp && 'whatsapp'].filter(Boolean);
  const usingTemplate = v.whatsapp && v.wa_mode === 'template';

  const body = () => ({
    audience_type: v.audience_type,
    audience_id: needsId ? Number(v.audience_id) : undefined,
    selection: v.selection,
    recipient_keys: v.selection === 'selected' ? [...picked] : undefined,
    channels,
    subject: v.email ? v.subject : undefined,
    message: v.message,
    whatsapp_template: usingTemplate ? v.whatsapp_template : undefined,
    whatsapp_language: usingTemplate ? v.whatsapp_language : undefined,
    whatsapp_params: usingTemplate ? v.whatsapp_params : undefined,
    scheduled_at: v.when === 'later' ? fromInputValue(v.scheduled_at) : undefined
  });
  const send = useApiMutation(() => post(EP.admin.messages, body()), {
    invalidate: [KEY],
    onSuccess: () => {
      setV((s) => ({ ...s, subject: '', message: '', whatsapp_params: [], when: 'now', scheduled_at: '' }));
      setPicked(new Set());
    }
  });
  const test = useApiMutation(() => post(EP.admin.messageTest, { ...body(), test_phone: v.test_phone || undefined }));

  const toggle = (key) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const list = v.audience_type === 'course' ? options.data?.courses : v.audience_type === 'store_plan' ? options.data?.store_plans : v.audience_type === 'master_class' ? options.data?.master_classes : null;
  const canSend =
    channels.length > 0 &&
    (!needsId || v.audience_id) &&
    chosen.length > 0 &&
    (!v.email || (v.subject.trim() && v.message.trim())) &&
    (!v.whatsapp || (usingTemplate ? v.whatsapp_template : v.message.trim())) &&
    (v.when === 'now' || v.scheduled_at);
  const placeholders = ['{first_name}', '{name}', '{course}', ...(v.audience_type === 'master_class' ? ['{join_link}'] : [])];

  return (
    <Card>
      <CardHeader title="Send a message" description="To everyone in a course, store plan or master class - or to the people you pick" />
      <form
        className="grid gap-4 p-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <Field label="Send to" htmlFor="cm_type">
          <Select
            id="cm_type"
            value={v.audience_type}
            onChange={(e) => {
              setV((s) => ({ ...s, audience_type: e.target.value, audience_id: '', selection: 'all' }));
              setPicked(new Set());
            }}
          >
            {AUDIENCES.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {needsId ? (
          <Field label={humanize(v.audience_type)} htmlFor="cm_id" required>
            <Select
              id="cm_id"
              value={v.audience_id}
              onChange={(e) => {
                setV((s) => ({ ...s, audience_id: e.target.value, selection: 'all' }));
                setPicked(new Set());
              }}
              required
            >
              <option value="">{options.isPending ? 'Loading...' : 'Choose'}</option>
              {(list || []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title || o.name}
                  {o.start_at ? ` (${new Date(o.start_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })})` : ''}
                  {o.status && !['published', 'active'].includes(o.status) ? ` - ${o.status}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <div className="hidden sm:block" />
        )}

        {(!needsId || v.audience_id) && (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3 sm:col-span-2">
            {audience.isPending ? (
              <Loader />
            ) : audience.isError ? (
              <p className="text-sm text-red-600">{getErrorMessage(audience.error)}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="cm_sel" className="accent-brand-700" checked={v.selection === 'all'} onChange={() => setV((s) => ({ ...s, selection: 'all' }))} />
                    Everyone ({contacts.length})
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="cm_sel" className="accent-brand-700" checked={v.selection === 'selected'} onChange={() => setV((s) => ({ ...s, selection: 'selected' }))} />
                    Choose people {v.selection === 'selected' ? `(${picked.size} selected)` : ''}
                  </label>
                  <span className="text-slate-500">
                    {audience.data.counts.email} with email · {audience.data.counts.whatsapp} with WhatsApp
                  </span>
                </div>
                {v.selection === 'selected' && (
                  <>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
                      <Input className="pl-9" placeholder="Search name, email or phone" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search people" />
                    </div>
                    <div className="flex gap-3 text-xs">
                      <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setPicked(new Set([...picked, ...shown.map((c) => c.key)]))}>
                        Select all shown
                      </button>
                      <button type="button" className="font-medium text-slate-500 hover:underline" onClick={() => setPicked(new Set())}>
                        Clear
                      </button>
                    </div>
                    <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
                      {shown.map((c) => (
                        <label key={c.key} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                          <input type="checkbox" className="size-4 accent-brand-700" checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-medium text-slate-800">{c.name || c.email}</span> <span className="text-xs text-slate-500">{c.email}</span>
                          </span>
                          <span className={cn('text-xs', c.phone ? 'text-slate-500' : 'text-slate-300')}>{c.phone || 'no phone'}</span>
                          {c.whatsapp_opted_out && <Badge>WhatsApp off</Badge>}
                          {c.email_opted_out && <Badge>Email off</Badge>}
                        </label>
                      ))}
                      {!shown.length && <p className="px-3 py-4 text-center text-sm text-slate-500">Nobody found.</p>}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        <fieldset className="flex flex-wrap gap-5 text-sm sm:col-span-2">
          <legend className="mb-2 text-sm font-medium text-slate-700">Channels</legend>
          <label className={cn('flex items-center gap-2', !options.data?.channels?.email && 'opacity-50')}>
            <input type="checkbox" className="size-4 accent-brand-700" checked={v.email} onChange={set('email')} disabled={!options.data?.channels?.email} />
            <Mail className="size-4" aria-hidden /> Email {options.data && !options.data.channels.email && '(not set up)'}
          </label>
          <label className={cn('flex items-center gap-2', !options.data?.channels?.whatsapp && 'opacity-50')}>
            <input type="checkbox" className="size-4 accent-brand-700" checked={v.whatsapp} onChange={set('whatsapp')} disabled={!options.data?.channels?.whatsapp} />
            <MessageCircle className="size-4 text-green-600" aria-hidden /> WhatsApp {options.data && !options.data.channels.whatsapp && '(not set up)'}
          </label>
        </fieldset>

        {v.email && (
          <Field label="Email subject" htmlFor="cm_subject" required className="sm:col-span-2">
            <Input id="cm_subject" value={v.subject} onChange={set('subject')} maxLength={255} />
          </Field>
        )}
        {(v.email || (v.whatsapp && v.wa_mode === 'text')) && (
          <Field label="Message" htmlFor="cm_message" required className="sm:col-span-2" hint={`Placeholders: ${placeholders.join(' ')}`}>
            <Textarea id="cm_message" rows={6} value={v.message} onChange={set('message')} maxLength={4096} />
          </Field>
        )}

        {v.whatsapp && (
          <div className="space-y-3 rounded-xl border border-green-200 bg-green-50/40 p-3 sm:col-span-2">
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="cm_wa" className="accent-brand-700" checked={v.wa_mode === 'template'} onChange={() => setV((s) => ({ ...s, wa_mode: 'template' }))} />
                Approved template (reaches everyone)
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="cm_wa" className="accent-brand-700" checked={v.wa_mode === 'text'} onChange={() => setV((s) => ({ ...s, wa_mode: 'text' }))} />
                Same text as above
              </label>
            </div>
            {v.wa_mode === 'text' ? (
              <p className="text-xs text-amber-800">
                WhatsApp only delivers plain text to people who messaged you in the last 24 hours. Use an approved template to reach everyone.
              </p>
            ) : templates.isError ? (
              <div className="space-y-2">
                <p className="text-xs text-amber-800">{getErrorMessage(templates.error)} You can type the template name instead.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input placeholder="Template name" value={v.whatsapp_template} onChange={set('whatsapp_template')} aria-label="Template name" />
                  <Input placeholder="Language, e.g. en" value={v.whatsapp_language} onChange={set('whatsapp_language')} aria-label="Template language" />
                </div>
                <ParamInputs count={4} values={v.whatsapp_params} onChange={(list) => setV((s) => ({ ...s, whatsapp_params: list }))} optional placeholders={placeholders} />
              </div>
            ) : (
              <>
                <Field label="Template" htmlFor="cm_tpl">
                  <Select
                    id="cm_tpl"
                    value={v.whatsapp_template ? `${v.whatsapp_template}|${v.whatsapp_language}` : ''}
                    onChange={(e) => {
                      const [name, language] = e.target.value.split('|');
                      setV((s) => ({ ...s, whatsapp_template: name || '', whatsapp_language: language || '', whatsapp_params: [] }));
                    }}
                  >
                    <option value="">{templates.isPending ? 'Loading templates...' : 'Choose an approved template'}</option>
                    {(templates.data || []).map((t) => (
                      <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
                        {t.name} ({t.language}, {humanize(String(t.category || '').toLowerCase())})
                      </option>
                    ))}
                  </Select>
                </Field>
                {template && (
                  <>
                    <p className="whitespace-pre-line rounded-lg bg-white px-3 py-2 text-sm text-slate-700 ring-1 ring-slate-200">{template.body}</p>
                    <ParamInputs count={template.params} values={v.whatsapp_params} onChange={(list) => setV((s) => ({ ...s, whatsapp_params: list }))} placeholders={placeholders} />
                  </>
                )}
              </>
            )}
          </div>
        )}

        <Field label="When" htmlFor="cm_when">
          <Select id="cm_when" value={v.when} onChange={set('when')}>
            <option value="now">Send now</option>
            <option value="later">Schedule</option>
          </Select>
        </Field>
        {v.when === 'later' ? (
          <Field label="Date and time (IST)" htmlFor="cm_at" required>
            <Input id="cm_at" type="datetime-local" value={v.scheduled_at} onChange={set('scheduled_at')} required />
          </Field>
        ) : (
          <div className="hidden sm:block" />
        )}

        <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4 sm:col-span-2">
          <Button type="submit" loading={send.isPending} disabled={!canSend}>
            {v.when === 'later' ? 'Schedule' : 'Send'} to {chosen.length} {chosen.length === 1 ? 'person' : 'people'}
          </Button>
          <Button type="button" variant="secondary" loading={test.isPending} disabled={!channels.length} onClick={() => test.mutate()}>
            Send a test to me
          </Button>
          {v.whatsapp && (
            <Input className="h-10 w-48" placeholder="Test WhatsApp number" value={v.test_phone} onChange={set('test_phone')} aria-label="Test WhatsApp number (optional)" />
          )}
        </div>
      </form>
    </Card>
  );
}

function ParamInputs({ count, values, onChange, placeholders, optional = false }) {
  if (!count) return <p className="text-xs text-slate-500">This template has no variables.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {Array.from({ length: count }, (_, i) => (
        <Field key={i} label={`{{${i + 1}}}${optional ? ' (if the template has it)' : ''}`} htmlFor={`cm_p${i}`}>
          <Input
            id={`cm_p${i}`}
            value={values[i] || ''}
            placeholder={i === 0 ? '{first_name}' : ''}
            onChange={(e) => {
              const next = [...values];
              next[i] = e.target.value;
              while (next.length && !next[next.length - 1]) next.pop();
              onChange(next);
            }}
          />
        </Field>
      ))}
      <p className="text-xs text-slate-500 sm:col-span-2">You can use {placeholders.join(' ')} in the values.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ report */

function Report({ id }) {
  const [status, setStatus] = useState('');
  const key = [...KEY, id, status];
  const q = useQuery({ queryKey: key, queryFn: () => get(EP.admin.message(id), { status: status || undefined, limit: 100 }).then((r) => r.data), refetchInterval: 5000 });
  const retry = useApiMutation((deliveryId) => post(EP.admin.messageRetry(id), deliveryId ? { delivery_id: deliveryId } : {}), { invalidate: [KEY] });
  const cancel = useApiMutation(() => post(EP.admin.messageCancel(id)), { invalidate: [KEY] });
  if (q.isPending) return <Loader />;
  if (q.isError) return <p className="text-sm text-red-600">{getErrorMessage(q.error)}</p>;
  const { campaign: c, deliveries } = q.data;
  return (
    <div className="space-y-4 text-sm">
      <div className="grid gap-2 sm:grid-cols-2">
        <p>
          <span className="text-slate-500">To:</span> {c.audience_label || humanize(c.audience_type)}
          {c.selection === 'selected' ? ' (selected people)' : ''}
        </p>
        <p>
          <span className="text-slate-500">When:</span> {formatDateTime(c.scheduled_at)}
        </p>
        <p>
          <span className="text-slate-500">Status:</span> <Badge tone={CAMPAIGN_TONE[c.status] || 'gray'}>{humanize(c.status)}</Badge> {c.sent_count}/{c.total_count} sent
          {c.failed_count ? `, ${c.failed_count} failed` : ''}
          {c.skipped_count ? `, ${c.skipped_count} skipped` : ''}
        </p>
        <p>
          <span className="text-slate-500">By:</span> {c.kind === 'automatic' ? 'Automatic' : fullName(c.creator) || '-'}
        </p>
      </div>
      {c.kind === 'broadcast' && (
        <div className="rounded-lg bg-slate-50 p-3">
          {c.subject && <p className="font-medium text-slate-900">{c.subject}</p>}
          {c.message && <p className="mt-1 whitespace-pre-line text-slate-700">{c.message}</p>}
          {c.whatsapp_template && <p className="mt-1 text-xs text-slate-500">WhatsApp template: {c.whatsapp_template}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Filter by status" className="h-9 w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {['queued', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled'].map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
        {c.failed_count > 0 && (
          <Button size="sm" variant="secondary" loading={retry.isPending} onClick={() => retry.mutate()}>
            Retry failed
          </Button>
        )}
        {['scheduled', 'sending'].includes(c.status) && (
          <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            Stop sending
          </Button>
        )}
      </div>
      <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
        {deliveries.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span className="min-w-0 truncate">
              {d.channel === 'whatsapp' ? <MessageCircle className="mr-1.5 inline size-4 text-green-600" aria-label="WhatsApp" /> : <Mail className="mr-1.5 inline size-4 text-slate-500" aria-label="Email" />}
              <span className="font-medium text-slate-800">{d.name || d.to_address || '-'}</span> <span className="text-xs text-slate-500">{d.to_address}</span>
            </span>
            <span className="flex items-center gap-2">
              {d.error && <span className="max-w-xs truncate text-xs text-red-600" title={d.error}>{d.error}</span>}
              <Badge tone={DELIVERY_TONE[d.status] || 'gray'}>{humanize(d.status)}</Badge>
              {d.status === 'failed' && (
                <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => retry.mutate(d.id)}>
                  Retry
                </button>
              )}
            </span>
          </div>
        ))}
        {!deliveries.length && <p className="px-3 py-4 text-center text-slate-500">Nothing here.</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ in-app */

function AnnouncementForm() {
  const blank = { audience: 'all_users', title: '', message: '' };
  const [v, setV] = useState(blank);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
  const send = useApiMutation(() => post(EP.admin.notifications, v), { onSuccess: () => setV(blank) });

  return (
    <Card>
      <CardHeader title="In-app announcement" description="Appears in the notification bell of the selected users" />
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <Field label="Audience" htmlFor="an_audience">
          <Select id="an_audience" value={v.audience} onChange={set('audience')}>
            <option value="all_users">All users</option>
            <option value="all_students">All students</option>
            <option value="all_tutors">All tutors</option>
          </Select>
        </Field>
        <Field label="Title" htmlFor="an_title" required>
          <Input id="an_title" value={v.title} onChange={set('title')} required />
        </Field>
        <Field label="Message" htmlFor="an_message" required>
          <Textarea id="an_message" rows={3} value={v.message} onChange={set('message')} required />
        </Field>
        <Button type="submit" loading={send.isPending}>
          Publish announcement
        </Button>
      </form>
    </Card>
  );
}
