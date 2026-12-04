'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { get, put, post } from '@/lib/api/client';
import { EP } from '@/lib/api/endpoints';
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select } from '@/components/ui';
import { QueryState } from '@/components/feedback/States';
import { Loader } from '@/components/feedback/Loader';
import { useApiMutation } from '@/hooks/useApiMutation';
import { cn, humanize } from '@/lib/utils';

const KEY = ['admin', 'settings'];
const TESTABLE = ['email', 'whatsapp', 'zoom', 'meetings', 'storage', 'woocommerce'];

/** Names shown for values of choice settings. */
const OPTION_LABELS = { zoom: 'Zoom', webinar_gg: 'webinar.gg', manual: 'Own link (paste it)', meeting: 'Meeting', webinar: 'Webinar' };

/** Help under settings that need it. */
const HINTS = {
  meeting_default_provider: 'Preselected when a live class or master class is scheduled. It can be changed per class.',
  meeting_default_type: 'Zoom webinars need the Zoom Webinar add-on. webinar.gg rooms are always webinars.',
  webinar_gg_api_token: 'webinar.gg > Settings > Integrations > create an API token. Then click "Test connection" to get the webhook address for webinar.gg.',
  webinar_gg_api_url: 'Leave as it is unless webinar.gg tells you otherwise.',
  webinar_gg_webhook_key: 'Created automatically. Changing it makes the old webhook address stop working.',
  webinar_gg_webhook_secret: 'Optional: the signing secret webinar.gg shows for webhooks.',
  whatsapp_business_account_id: 'WhatsApp Manager > Account tools. Needed to pick approved templates in Communications.',
  whatsapp_webhook_verify_token: 'Any secret word. Enter the same word in Meta app > WhatsApp > Configuration > Webhook (callback: <API address>/api/v1/webhooks/whatsapp, field "messages").',
  whatsapp_app_secret: 'Meta app > App settings > Basic > App secret. Needed for delivery reports and STOP replies.',
  live_class_remind_minutes: 'How many minutes before a course live class the "starting soon" message with the join link goes out.',
  whatsapp_template_language: 'Language code of your templates, e.g. en or en_US or hi.',
  whatsapp_template_mc_confirmed: 'Approved template name. Body variables: {{1}} first name, {{2}} class title, {{3}} date and time, {{4}} when the join link comes (e.g. "sent 1 day before and 15 minutes before the class").',
  whatsapp_template_class_day_before: 'Variables: {{1}} first name, {{2}} class title, {{3}} date and time.',
  whatsapp_template_class_starting: 'Variables: {{1}} first name, {{2}} class title, {{3}} date and time, {{4}} join link.',
  whatsapp_template_class_rescheduled: 'Variables: {{1}} first name, {{2}} class title, {{3}} new date and time.',
  live_class_notify_scheduled: 'Email (and WhatsApp) the class details to every student enrolled in the course as soon as a live class is scheduled.',
  whatsapp_template_class_scheduled: 'Sent when a live class is scheduled. Variables: {{1}} first name, {{2}} class title, {{3}} date and time.',
  whatsapp_template_class_cancelled: 'Variables: {{1}} first name, {{2}} class title, {{3}} date and time.',
  messaging_rate_per_minute: 'Email + WhatsApp messages sent per minute. Keep it within your email provider’s limits.'
};

/**
 * Platform settings grouped like the API. Secrets come back masked; leaving a masked value unchanged keeps the
 * stored secret. Choice / on-off settings are dropdowns.
 */
export default function AdminSettingsPage() {
  const [group, setGroup] = useState('general');
  const query = useQuery({ queryKey: KEY, queryFn: () => get(EP.admin.settings).then((r) => r.data) });

  return (
    <>
      <PageHeader title="Settings" />
      <QueryState query={query} loading={<Loader />}>
        {(d) => (
          <>
            <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200" aria-label="Settings groups">
              {d.groups.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGroup(g)}
                  className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', group === g ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-800')}
                >
                  {humanize(g)}
                </button>
              ))}
            </nav>
            <SettingsForm key={group} group={group} settings={d.settings[group] || {}} />
          </>
        )}
      </QueryState>
    </>
  );
}

function SettingsForm({ group, settings }) {
  const initial = Object.fromEntries(Object.entries(settings).map(([k, s]) => [k, s.value ?? '']));
  const [values, setValues] = useState(initial);
  const save = useApiMutation(
    () => {
      const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => String(v) !== String(initial[k])));
      return put(EP.admin.settingsGroup(group), changed);
    },
    { invalidate: [KEY] }
  );
  const [testResult, setTestResult] = useState(null);
  const test = useApiMutation(() => post(EP.admin.settingsTest(group), {}), { onSuccess: (res) => setTestResult(res?.data?.webhook_url ? res.message : null) });
  const setValue = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));

  return (
    <Card className="max-w-3xl">
      <CardHeader title={`${humanize(group)} settings`} />
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {Object.entries(settings).map(([key, s]) => {
          const value = typeof values[key] === 'object' ? JSON.stringify(values[key]) : values[key];
          const options = s.options || (s.type === 'boolean' ? ['true', 'false'] : null);
          return (
            <Field
              key={key}
              htmlFor={key}
              label={
                <span className="inline-flex items-center gap-2">
                  {humanize(key)}
                  {s.is_configured && <CircleCheck className="size-3.5 text-green-600" aria-label="Configured" />}
                  <Badge>{s.source}</Badge>
                </span>
              }
              hint={[HINTS[key], s.is_secret ? 'Secret - leave the masked value to keep the current one.' : null].filter(Boolean).join(' ') || undefined}
            >
              {options ? (
                <Select id={key} value={String(value)} onChange={setValue(key)}>
                  {options.map((o) => (
                    <option key={o} value={o}>
                      {s.type === 'boolean' ? (o === 'true' ? 'On' : 'Off') : OPTION_LABELS[o] || humanize(o)}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input id={key} type={s.is_secret ? 'password' : s.type === 'number' ? 'number' : 'text'} autoComplete="off" value={value} onChange={setValue(key)} />
              )}
            </Field>
          );
        })}
        {Object.keys(settings).length === 0 && <p className="text-sm text-slate-500">No settings in this group.</p>}
        <div className="flex gap-2">
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
          {TESTABLE.includes(group) && (
            <Button type="button" variant="secondary" loading={test.isPending} onClick={() => test.mutate()}>
              Test connection
            </Button>
          )}
        </div>
        {testResult && (
          <p className="break-all rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
            {testResult}
          </p>
        )}
      </form>
    </Card>
  );
}
