import { Op } from 'sequelize';
import {
  MessageCampaign,
  MessageDelivery,
  MessageOptOut,
  User,
  Role,
  Enrollment,
  Course,
  Order,
  OrderItem,
  StorePlan,
  MasterClass,
  MasterClassRegistration,
  LiveClass
} from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { getSetting, getGroupSettings } from './settingsService.js';
import { sendBrandedMessage, isMailConfigured } from './mailService.js';
import { sendWhatsAppMessage, isWhatsAppConfigured, normalizePhone, templateMessage } from './whatsappService.js';
import { masterClassJoinLink, liveClassJoinLink, unsubscribeLink } from './joinLinkService.js';

/**
 * Email + WhatsApp messaging.
 *
 * Everything goes through one persistent queue: a message_campaigns row (who / what / when) and one
 * message_deliveries row per person and channel. The scheduler sends queued rows every 30 seconds at the
 * configured rate (messaging_rate_per_minute), so a server restart never loses or repeats a message.
 *
 *  Admin messages (kind = broadcast)  Admin > Communications: a course / store plan / master class / all
 *    students -> everybody or selected people, email and/or WhatsApp, now or at a set time.
 *  Automatic messages (kind = automatic)
 *    mc_confirmed         right after a master class seat is paid (join link only if no reminder will carry it)
 *    mc_day_before        24 hours before a master class          (per class: remind_day_before)
 *    mc_starting          N minutes before, with the join link    (per class: remind_before_start / remind_minutes)
 *    mc_rescheduled / mc_cancelled
 *    lc_scheduled         when a course live class is scheduled, to students who bought / are enrolled in the course
 *    lc_day_before / lc_starting / lc_rescheduled / lc_cancelled   course live classes, to enrolled students
 *      (Admin > Settings > Messaging)
 *  Every automatic message has a dedupe_key (event + person + channel + class start time), so it goes out once,
 *  and again only if the class is moved to a new time.
 *
 * WhatsApp: Meta only delivers a business-initiated message as an approved template. Template names are set in
 * Admin > Settings > Messaging (automatic) or picked when composing (admin messages); without one a plain text
 * is sent, which only reaches people who wrote to you in the last 24 hours.
 * Opt-outs: a WhatsApp reply STOP blocks all WhatsApp messages to that number; the unsubscribe link in admin
 * emails blocks admin emails (class reminders a person paid for are still emailed).
 */

const LOG = '[Messaging]';
const DAY = 24 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const CHANNELS = ['email', 'whatsapp'];
export const AUDIENCE_TYPES = ['course', 'store_plan', 'master_class', 'all_students'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (v, n) => String(v ?? '').slice(0, n);
/** JSON columns come back as text on MariaDB. */
const asJson = (v, fallback) => {
  if (v === null || v === undefined || v === '') return fallback;
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';

/* ------------------------------------------------------------------ texts */

export const formatWhen = (date, timezone = 'Asia/Kolkata') => {
  const zone = timezone || 'Asia/Kolkata';
  const text = new Date(date).toLocaleString('en-IN', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return zone === 'Asia/Kolkata' ? `${text} IST` : `${text} (${zone})`;
};

/** Fills {first_name} / {{first_name}} style placeholders. Unknown placeholders are left as they are. */
export const fillPlaceholders = (text, ctx = {}) =>
  String(text ?? '').replace(/\{\{?\s*([a-z_]+)\s*\}?\}/gi, (whole, key) => {
    const value = ctx[key.toLowerCase()];
    return value === undefined || value === null ? whole : String(value);
  });

const TEMPLATE_SETTING = {
  mc_confirmed: 'whatsapp_template_mc_confirmed',
  lc_scheduled: 'whatsapp_template_class_scheduled',
  mc_day_before: 'whatsapp_template_class_day_before',
  lc_day_before: 'whatsapp_template_class_day_before',
  mc_starting: 'whatsapp_template_class_starting',
  lc_starting: 'whatsapp_template_class_starting',
  mc_rescheduled: 'whatsapp_template_class_rescheduled',
  lc_rescheduled: 'whatsapp_template_class_rescheduled',
  mc_cancelled: 'whatsapp_template_class_cancelled',
  lc_cancelled: 'whatsapp_template_class_cancelled'
};
export const EVENTS = Object.keys(TEMPLATE_SETTING);

/**
 * Text of an automatic message: { subject, text, buttonUrl, buttonLabel, params } - params are the WhatsApp
 * template variables {{1}} first name, {{2}} title, {{3}} date and time, {{4}} join link (confirmed / starting).
 */
export const automaticText = (event, c) => {
  const hi = `Hi ${c.first_name || 'there'},`;
  const what = c.kind === 'live_class' ? `the live class "${c.title}"${c.course ? ` (${c.course})` : ''}` : `"${c.title}"`;
  const link = c.link || '';
  const sign = '\n\nSee you there!\nAntariksh TV Academy';
  switch (event) {
    case 'mc_confirmed': {
      // No join link here: it comes with the reminders (1 day before / N minutes before). Only when both reminders
      // are switched off for this class (or the day-before one is skipped and the other is off) is it sent now,
      // otherwise the buyer would never get it.
      const when = [c.remind_day_before && '1 day before', c.remind_before_start && `${c.minutes || 15} minutes before`].filter(Boolean);
      const linkNote = when.length
        ? `You will get your joining link ${when.join(' and again ')} the class starts.`
        : link
          ? `Your personal join link: ${link}\n(It opens the class when it starts. Please don't share it: it is only for you.)`
          : 'We will send your joining link before the class starts.';
      const sendLinkNow = !when.length && Boolean(link);
      return {
        subject: `You're in: ${c.title}`,
        text: [
          `${hi}\n\nThank you! Your seat for ${what} is confirmed.\n`,
          'Master class details',
          `Class: ${c.title}`,
          `When: ${c.when}`,
          c.duration && `Duration: about ${c.duration}`,
          'Where: online, live (join from your phone or computer)',
          c.description && `\n${c.description}`,
          `\n${linkNote}`,
          c.paid ? 'Your GST invoice is in a separate email.' : ''
        ].filter(Boolean).join('\n') + sign,
        buttonUrl: sendLinkNow ? link : '',
        buttonLabel: 'Your join link',
        // {{4}} of an approved WhatsApp template: the link only when no reminder will carry it
        params: [c.first_name, c.title, c.when, sendLinkNow ? link : when.length ? `sent ${when.join(' and ')} the class` : 'sent before the class']
      };
    }
    case 'lc_scheduled':
      return {
        subject: `New live class: ${c.title}`,
        text: [
          `${hi}\n\nA new live class has been scheduled for your course${c.course ? ` "${c.course}"` : ''}.\n`,
          `Class: ${c.title}`,
          `When: ${c.when}`,
          c.duration && `Duration: ${c.duration}`,
          c.tutor && `Tutor: ${c.tutor}`,
          c.description && `\n${c.description}`,
          `\nWe will remind you before it starts and send your join link${c.minutes ? ` ${c.minutes} minutes before` : ''}. You can also join from the Live Classes page of your account.${sign}`
        ].filter(Boolean).join('\n'),
        buttonUrl: c.page_url || '',
        buttonLabel: 'View live classes',
        params: [c.first_name, c.title, c.when]
      };
    case 'mc_day_before':
    case 'lc_day_before':
      return {
        subject: `Tomorrow: ${c.title}`,
        text: `${hi}\n\nA reminder that ${what} starts tomorrow.\n\nWhen: ${c.when}\n\n${
          link ? `Your join link: ${link}${c.remind_before_start ? `\nWe will send it again ${c.minutes ? `${c.minutes} minutes` : 'shortly'} before the class starts.` : ''}` : 'We will send your join link shortly before it starts.'
        }${sign}`,
        buttonUrl: link,
        buttonLabel: 'Your join link',
        params: [c.first_name, c.title, c.when]
      };
    case 'mc_starting':
    case 'lc_starting':
      return {
        subject: `Starting ${c.minutes ? `in ${c.minutes} minutes` : 'soon'}: ${c.title}`,
        text: `${hi}\n\n${what.charAt(0).toUpperCase()}${what.slice(1)} starts ${c.minutes ? `in ${c.minutes} minutes` : 'soon'} (${c.when}).\n\n${link ? `Join here: ${link}` : 'Join from your Live Classes page.'}${sign}`,
        buttonUrl: link,
        buttonLabel: 'Join now',
        params: [c.first_name, c.title, c.when, link || '-']
      };
    case 'mc_rescheduled':
    case 'lc_rescheduled':
      return {
        subject: `New time: ${c.title}`,
        text: `${hi}\n\n${what.charAt(0).toUpperCase()}${what.slice(1)} has moved to a new time.\n\nNew time: ${c.when}\n\nYour seat stays booked. We will remind you before it starts.\n\nAntariksh TV Academy`,
        buttonUrl: '',
        params: [c.first_name, c.title, c.when]
      };
    case 'mc_cancelled':
    case 'lc_cancelled':
      return {
        subject: `Cancelled: ${c.title}`,
        text: `${hi}\n\nWe're sorry: ${what}, planned for ${c.when}, has been cancelled.${c.kind === 'master_class' ? '\n\nOur team will contact you about your payment.' : ''}\n\nAntariksh TV Academy`,
        buttonUrl: '',
        params: [c.first_name, c.title, c.when]
      };
    default:
      return { subject: c.title || 'Message', text: c.title || '', buttonUrl: '', params: [] };
  }
};

/* ------------------------------------------------------------------ audiences */

const USER_ATTRS = ['id', 'first_name', 'last_name', 'email', 'phone', 'status'];
const userContact = (u) => ({
  key: `u${u.id}`,
  user_id: u.id,
  registration_id: null,
  name: [u.first_name, u.last_name].filter(Boolean).join(' '),
  first_name: u.first_name || firstName(u.email),
  email: u.email || null,
  phone: u.phone || null
});
const registrationContact = (r) => ({
  key: `r${r.id}`,
  user_id: r.user_id || null,
  registration_id: r.id,
  name: r.name || r.email,
  first_name: firstName(r.name || r.email),
  email: r.email || null,
  phone: r.phone || null
});

/** People of an audience: { label, contacts: [{ key, user_id, registration_id, name, first_name, email, phone }] }. */
export const audienceContacts = async (type, id) => {
  if (!AUDIENCE_TYPES.includes(type)) throw ApiError.badRequest(`audience_type must be one of ${AUDIENCE_TYPES.join(', ')}.`);
  if (type !== 'all_students' && !id) throw ApiError.badRequest('Choose the course, store plan or master class.');

  if (type === 'course') {
    const course = await Course.findByPk(id, { attributes: ['id', 'title'] });
    if (!course) throw ApiError.notFound('Course not found.');
    const rows = await Enrollment.findAll({
      where: { course_id: id, status: { [Op.in]: ['active', 'completed'] } },
      include: [{ model: User, as: 'student', attributes: USER_ATTRS }]
    });
    const seen = new Set();
    const contacts = rows.map((e) => e.student).filter((u) => u && !seen.has(u.id) && seen.add(u.id)).map(userContact);
    return { label: course.title, contacts };
  }
  if (type === 'store_plan') {
    const plan = await StorePlan.findByPk(id, { attributes: ['id', 'name'] });
    if (!plan) throw ApiError.notFound('Store plan not found.');
    const items = await OrderItem.findAll({
      where: { store_plan_id: id },
      attributes: ['order_id'],
      include: [{ model: Order, as: 'order', attributes: ['user_id'], where: { status: 'paid' } }]
    });
    const ids = [...new Set(items.map((i) => i.order?.user_id).filter(Boolean))];
    const users = ids.length ? await User.findAll({ where: { id: { [Op.in]: ids } }, attributes: USER_ATTRS }) : [];
    return { label: plan.name, contacts: users.map(userContact) };
  }
  if (type === 'master_class') {
    const mc = await MasterClass.findByPk(id, { attributes: ['id', 'title'] });
    if (!mc) throw ApiError.notFound('Master class not found.');
    const regs = await MasterClassRegistration.findAll({ where: { master_class_id: id, status: 'registered' }, order: [['created_at', 'ASC']] });
    return { label: mc.title, contacts: regs.map(registrationContact) };
  }
  const users = await User.findAll({
    where: { status: 'active' },
    attributes: USER_ATTRS,
    include: [{ model: Role, as: 'role', attributes: [], where: { name: 'student' } }]
  });
  return { label: 'All students', contacts: users.map(userContact) };
};

/* ------------------------------------------------------------------ queue */

const optedOut = async (channel, addresses) => {
  if (!addresses.length) return new Set();
  const rows = await MessageOptOut.findAll({ where: { channel, address: { [Op.in]: addresses } }, attributes: ['address'] });
  return new Set(rows.map((r) => r.address));
};

/**
 * Adds one row per (person, channel) to a campaign. People without an address, or who opted out, are recorded
 * as skipped. Rows whose dedupe_key already exists are ignored. Returns the number of new rows.
 * recipients: [{ user_id, registration_id, name, email, phone, context, dedupe }]
 */
export const addRecipients = async (campaign, recipients, { respectEmailOptOut = false } = {}) => {
  const channels = String(campaign.channels).split(',').filter((c) => CHANNELS.includes(c));
  const country = (await getSetting('whatsapp_default_country_code')) || '91';
  const emails = recipients.map((r) => String(r.email || '').trim().toLowerCase()).filter(Boolean);
  const phones = recipients.map((r) => normalizePhone(r.phone, country)).filter(Boolean);
  const blockedEmails = respectEmailOptOut ? await optedOut('email', emails) : new Set();
  const blockedPhones = await optedOut('whatsapp', phones);

  const rows = [];
  for (const r of recipients) {
    for (const channel of channels) {
      const address = channel === 'email' ? String(r.email || '').trim().toLowerCase() || null : normalizePhone(r.phone, country);
      let status = 'queued';
      let error = null;
      if (!address) [status, error] = ['skipped', channel === 'email' ? 'No email address' : 'No phone number'];
      else if ((channel === 'email' ? blockedEmails : blockedPhones).has(address)) [status, error] = ['skipped', 'Unsubscribed'];
      rows.push({
        campaign_id: campaign.id,
        channel,
        user_id: r.user_id || null,
        registration_id: r.registration_id || null,
        name: clip(r.name, 255) || null,
        to_address: address,
        status,
        error,
        dedupe_key: r.dedupe ? clip(`${r.dedupe}:${channel}`, 191) : null,
        context: r.context || null
      });
    }
  }
  if (!rows.length) return 0;
  const before = await MessageDelivery.count({ where: { campaign_id: campaign.id } });
  await MessageDelivery.bulkCreate(rows, { ignoreDuplicates: true });
  const added = (await MessageDelivery.count({ where: { campaign_id: campaign.id } })) - before;
  if (added) await refreshCampaign(campaign.id);
  return added;
};

/** Recounts a campaign and sets its status from its rows. */
export const refreshCampaign = async (campaignId) => {
  const campaign = await MessageCampaign.findByPk(campaignId);
  if (!campaign) return null;
  const rows = await MessageDelivery.findAll({
    where: { campaign_id: campaignId },
    attributes: ['status', [MessageDelivery.sequelize.fn('COUNT', '*'), 'n']],
    group: ['status'],
    raw: true
  });
  const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  const sent = (by.sent || 0) + (by.delivered || 0) + (by.read || 0);
  const failed = by.failed || 0;
  const skipped = by.skipped || 0;
  const open = (by.queued || 0) + (by.sending || 0);
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  let status = campaign.status;
  if (campaign.status !== 'cancelled' && total) {
    if (open) status = new Date(campaign.scheduled_at) > new Date() ? 'scheduled' : 'sending';
    else if (!sent) status = 'failed';
    else if (failed) status = 'partial';
    else status = 'sent';
  }
  await campaign.update({
    total_count: total,
    sent_count: sent,
    failed_count: failed,
    skipped_count: skipped,
    status,
    finished_at: open ? null : campaign.finished_at || new Date()
  });
  return campaign;
};

/** Text of one delivery: { subject, text, buttonUrl, buttonLabel, template } */
const renderDelivery = async (campaign, delivery) => {
  const ctx = asJson(delivery.context, {});
  if (campaign.kind === 'automatic') {
    const msg = automaticText(campaign.event, ctx);
    const name = TEMPLATE_SETTING[campaign.event] ? await getSetting(TEMPLATE_SETTING[campaign.event]) : '';
    const language = await getSetting('whatsapp_template_language');
    return { ...msg, template: name ? templateMessage(name, language, msg.params) : null };
  }
  const subject = fillPlaceholders(campaign.subject || campaign.audience_label || 'Message', ctx);
  const text = fillPlaceholders(campaign.message || '', ctx);
  const stored = asJson(campaign.whatsapp_params, []);
  const params = Array.isArray(stored) ? stored.map((p) => fillPlaceholders(p, ctx)) : [];
  return {
    subject,
    text,
    buttonUrl: '',
    template: campaign.whatsapp_template ? templateMessage(campaign.whatsapp_template, campaign.whatsapp_language || 'en', params) : null
  };
};

const deliver = async (campaign, delivery) => {
  const ctx = asJson(delivery.context, {});
  if (ctx.expires_at && new Date(ctx.expires_at) < new Date()) return { sent: false, skipped: true, error: 'Too late: the class has already started or ended' };
  const msg = await renderDelivery(campaign, delivery);
  if (delivery.channel === 'email') {
    const unsubscribeUrl = campaign.kind === 'broadcast' ? await unsubscribeLink(delivery.to_address) : '';
    return sendBrandedMessage({ to: delivery.to_address, subject: msg.subject, message: msg.text, buttonUrl: msg.buttonUrl, buttonLabel: msg.buttonLabel, unsubscribeUrl });
  }
  if (msg.template) return sendWhatsAppMessage({ to: delivery.to_address, template: msg.template });
  const body = campaign.kind === 'broadcast' && msg.subject ? `*${msg.subject}*\n\n${msg.text}` : msg.text;
  return sendWhatsAppMessage({ to: delivery.to_address, message: clip(body, 4000) });
};

let running = false;

/**
 * Sends the next queued messages (campaigns that are due), at most messaging_rate_per_minute / 2 per call.
 * Called by the scheduler every 30 seconds and right after something is queued. Returns the number handled.
 */
export const processQueue = async ({ limit = null } = {}) => {
  if (running) return 0;
  running = true;
  const touched = new Set();
  let handled = 0;
  try {
    // A send that died with the server (crash / deploy) is put back in the queue.
    await MessageDelivery.update({ status: 'queued' }, { where: { status: 'sending', updated_at: { [Op.lt]: new Date(Date.now() - 10 * MIN) } } });

    const rate = Math.max(1, Number(await getSetting('messaging_rate_per_minute')) || 60);
    const batch = limit || Math.max(1, Math.ceil(rate / 2));
    const pause = Math.min(2000, Math.floor(60000 / rate));
    const due = await MessageDelivery.findAll({
      where: { status: 'queued' },
      include: [{ model: MessageCampaign, as: 'campaign', required: true, where: { status: { [Op.ne]: 'cancelled' }, scheduled_at: { [Op.lte]: new Date() } } }],
      order: [['id', 'ASC']],
      limit: batch
    });
    for (const delivery of due) {
      const [claimed] = await MessageDelivery.update({ status: 'sending' }, { where: { id: delivery.id, status: 'queued' } });
      if (!claimed) continue;
      touched.add(delivery.campaign_id);
      let result;
      try {
        result = await deliver(delivery.campaign, delivery);
      } catch (error) {
        result = { sent: false, error: error.message };
      }
      await delivery.update({
        status: result.sent ? 'sent' : result.skipped ? 'skipped' : 'failed',
        provider_message_id: result.messageId ? clip(result.messageId, 255) : null,
        error: result.sent ? null : clip(result.error || 'Not sent', 500),
        attempts: delivery.attempts + 1,
        sent_at: result.sent ? new Date() : null
      });
      handled += 1;
      if (pause) await sleep(pause);
    }
  } finally {
    for (const id of touched) await refreshCampaign(id).catch((e) => console.error(`${LOG} refresh ${id}: ${e.message}`));
    running = false;
  }
  return handled;
};

let kickTimer = null;
/** Sends what was just queued within a few seconds (instead of waiting for the next scheduler run). */
export const kickQueue = () => {
  if (process.env.NODE_ENV === 'test' && process.env.MESSAGING_TEST_KICK !== 'true') return;
  if (kickTimer) return;
  kickTimer = setTimeout(() => {
    kickTimer = null;
    processQueue().catch((e) => console.error(`${LOG} queue: ${e.message}`));
  }, 1500);
  kickTimer.unref?.();
};

/** Channels for automatic messages: switched on in Settings > Messaging and configured. */
export const automaticChannels = async () => {
  const cfg = await getGroupSettings('messaging');
  const out = [];
  if (cfg.messaging_email_enabled && (await isMailConfigured())) out.push('email');
  if (cfg.messaging_whatsapp_enabled && (await isWhatsAppConfigured())) out.push('whatsapp');
  return out;
};

/**
 * The automatic campaign for one round (event + class + due time), created on first use.
 * Returns null when no channel is available.
 */
const roundCampaign = async ({ event, audienceType, audienceId, label, dueAt, channels }) => {
  if (!channels.length) return null;
  const at = new Date(Math.floor(new Date(dueAt).getTime() / 1000) * 1000); // DATETIME has no milliseconds
  const where = { kind: 'automatic', event, audience_type: audienceType, audience_id: audienceId, scheduled_at: at };
  const existing = await MessageCampaign.findOne({ where });
  if (existing) {
    if (existing.channels !== channels.join(',')) await existing.update({ channels: channels.join(',') });
    return existing;
  }
  return MessageCampaign.create({ ...where, audience_label: clip(label, 255), selection: 'all', channels: channels.join(','), status: 'sending' });
};

/* ------------------------------------------------------------------ master classes */

const epoch = (d) => Math.floor(new Date(d).getTime() / 1000);
const mcEnd = (mc) => (mc.end_at ? new Date(mc.end_at) : new Date(new Date(mc.start_at).getTime() + 2 * 60 * MIN));
const durationLabel = (mins) => (mins > 0 ? (mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`) : '');
const mcContext = async (mc, reg) => ({
  kind: 'master_class',
  first_name: firstName(reg.name || reg.email),
  name: reg.name || reg.email,
  title: mc.title,
  when: formatWhen(mc.start_at, mc.timezone),
  link: await masterClassJoinLink(reg.id),
  minutes: mc.remind_minutes,
  // details for the confirmation email
  duration: mc.end_at ? durationLabel(Math.round((new Date(mc.end_at) - new Date(mc.start_at)) / MIN)) : '',
  description: clip(String(mc.short_description || '').trim(), 600),
  // the day-before reminder only goes to seats booked more than 24 hours before the start (see planReminders)
  remind_day_before: Boolean(mc.remind_day_before) && new Date(mc.start_at).getTime() - Date.now() > DAY,
  remind_before_start: Boolean(mc.remind_before_start),
  paid: Number(reg.amount_paid) > 0
});

/**
 * Queues one automatic master class message to the given seats (default: all registered seats).
 * force = a manual "send again" from the admin (new dedupe key, so it goes out even if it was sent before).
 */
export const queueMasterClassEvent = async (mc, event, { registrations = null, force = false, dueAt = null } = {}) => {
  const channels = await automaticChannels();
  if (!channels.length) return { queued: 0, reason: 'No channel is set up (Settings > Email / WhatsApp / Messaging).' };
  const regs = registrations || (await MasterClassRegistration.findAll({ where: { master_class_id: mc.id, status: 'registered' } }));
  if (!regs.length) return { queued: 0, reason: 'Nobody has a seat in this class.' };
  // Confirmations of one class share one campaign (keyed by the class's creation time, always in the past).
  const round = dueAt || (event === 'mc_confirmed' ? new Date(mc.created_at || Date.now()) : new Date());
  const campaign = await roundCampaign({ event, audienceType: 'master_class', audienceId: mc.id, label: mc.title, dueAt: force ? new Date() : round, channels });
  const stamp = force ? `manual${Date.now()}` : event === 'mc_confirmed' || event === 'mc_cancelled' ? 'once' : epoch(mc.start_at);
  const recipients = [];
  for (const reg of regs) {
    const context = await mcContext(mc, reg);
    if (event === 'mc_starting') context.expires_at = mcEnd(mc).toISOString();
    recipients.push({ ...registrationContact(reg), context, dedupe: `mc${mc.id}:r${reg.id}:${event}:${stamp}` });
  }
  const queued = await addRecipients(campaign, recipients);
  if (queued) kickQueue();
  return { queued, campaign_id: campaign.id };
};

/* ------------------------------------------------------------------ live classes */

const studentsOf = async (courseId) => {
  const rows = await Enrollment.findAll({
    where: { course_id: courseId, status: { [Op.in]: ['active', 'completed'] } },
    attributes: ['user_id', 'enrolled_at', 'created_at'],
    include: [{ model: User, as: 'student', attributes: USER_ATTRS, where: { status: 'active' } }]
  });
  return rows.filter((e) => e.student);
};

/** Queues one automatic live class message to the course's enrolled students. */
export const queueLiveClassEvent = async (liveClass, event, { dueAt = null, onlyEnrolledBefore = null } = {}) => {
  const channels = await automaticChannels();
  if (!channels.length) return { queued: 0 };
  const course = liveClass.course || (await Course.findByPk(liveClass.course_id, { attributes: ['id', 'title'] }));
  let students = await studentsOf(liveClass.course_id);
  if (onlyEnrolledBefore) students = students.filter((e) => new Date(e.enrolled_at || e.created_at) < onlyEnrolledBefore);
  if (!students.length) return { queued: 0 };
  const campaign = await roundCampaign({
    event,
    audienceType: 'live_class',
    audienceId: liveClass.id,
    label: `${liveClass.title}${course ? ` (${course.title})` : ''}`,
    dueAt: dueAt || new Date(),
    channels
  });
  const minutes = Number(await getSetting('live_class_remind_minutes')) || 15;
  const stamp = event === 'lc_cancelled' ? 'once' : epoch(liveClass.scheduled_start);
  // Extra details for the "new class scheduled" message.
  const extra = {};
  if (event === 'lc_scheduled') {
    const mins = Math.round((new Date(liveClass.scheduled_end) - new Date(liveClass.scheduled_start)) / MIN);
    const host = liveClass.tutor_id ? await User.findByPk(liveClass.tutor_id, { attributes: ['first_name', 'last_name'] }) : null;
    const front = String((await getSetting('frontend_url')) || '').replace(/\/+$/, '');
    Object.assign(extra, {
      duration: mins > 0 ? (mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`) : '',
      tutor: host ? [host.first_name, host.last_name].filter(Boolean).join(' ') : '',
      description: clip(liveClass.description || '', 600),
      page_url: front ? `${front}/student/live-classes` : ''
    });
  }
  const recipients = [];
  for (const e of students) {
    const u = e.student;
    recipients.push({
      ...userContact(u),
      context: {
        kind: 'live_class',
        first_name: u.first_name || firstName(u.email),
        name: [u.first_name, u.last_name].filter(Boolean).join(' '),
        title: liveClass.title,
        course: course?.title || '',
        when: formatWhen(liveClass.scheduled_start, liveClass.timezone),
        link: event === 'lc_starting' ? await liveClassJoinLink(liveClass.id, u.id) : '',
        minutes,
        ...extra,
        ...(event === 'lc_starting' && { expires_at: new Date(liveClass.scheduled_end).toISOString() })
      },
      dedupe: `lc${liveClass.id}:u${u.id}:${event}:${stamp}`
    });
  }
  const queued = await addRecipients(campaign, recipients);
  if (queued) kickQueue();
  return { queued, campaign_id: campaign.id };
};

/* ------------------------------------------------------------------ reminder planner */

/**
 * Runs every minute. Queues the reminders that are due; dedupe keys make repeated runs harmless, and a run that
 * was missed (server down) is caught up as long as the class has not started yet.
 *   day before:  from 24 h before the start until 2 h before; only seats booked before the 24 h mark
 *                (people who book later just got their confirmation).
 *   starting:    from N minutes before the start until 10 minutes after it.
 */
export const planReminders = async (now = new Date()) => {
  const t = now.getTime();
  let queued = 0;
  if (!(await automaticChannels()).length) return 0;

  const classes = await MasterClass.findAll({
    where: { status: 'published', start_at: { [Op.between]: [new Date(t - 10 * MIN), new Date(t + DAY + 5 * MIN)] } }
  });
  for (const mc of classes) {
    const start = new Date(mc.start_at).getTime();
    const minutes = Math.max(1, Number(mc.remind_minutes) || 15);
    if (mc.remind_day_before && t >= start - DAY && t < start - 2 * 60 * MIN) {
      const regs = await MasterClassRegistration.findAll({ where: { master_class_id: mc.id, status: 'registered', created_at: { [Op.lt]: new Date(start - DAY) } } });
      if (regs.length) queued += (await queueMasterClassEvent(mc, 'mc_day_before', { registrations: regs, dueAt: new Date(start - DAY) })).queued;
    }
    if (mc.remind_before_start && t >= start - minutes * MIN && t < start + 10 * MIN) {
      queued += (await queueMasterClassEvent(mc, 'mc_starting', { dueAt: new Date(start - minutes * MIN) })).queued;
    }
  }

  const cfg = await getGroupSettings('messaging');
  if (cfg.live_class_remind_day_before || cfg.live_class_remind_before_start) {
    const minutes = Math.max(1, Number(cfg.live_class_remind_minutes) || 15);
    const lcs = await LiveClass.findAll({
      where: { status: 'scheduled', scheduled_start: { [Op.between]: [new Date(t - 10 * MIN), new Date(t + DAY + 5 * MIN)] } },
      include: [{ model: Course, as: 'course', attributes: ['id', 'title'] }]
    });
    for (const lc of lcs) {
      const start = new Date(lc.scheduled_start).getTime();
      if (cfg.live_class_remind_day_before && t >= start - DAY && t < start - 2 * 60 * MIN) {
        queued += (await queueLiveClassEvent(lc, 'lc_day_before', { dueAt: new Date(start - DAY), onlyEnrolledBefore: new Date(start - DAY) })).queued;
      }
      if (cfg.live_class_remind_before_start && t >= start - minutes * MIN && t < start + 10 * MIN) {
        queued += (await queueLiveClassEvent(lc, 'lc_starting', { dueAt: new Date(start - minutes * MIN) })).queued;
      }
    }
  }
  return queued;
};

/* ------------------------------------------------------------------ admin messages */

/**
 * Creates an admin message (Admin > Communications).
 * { audience_type, audience_id, selection: all|selected, recipient_keys: ['u12','r5'], channels: ['email','whatsapp'],
 *   subject, message, whatsapp_template, whatsapp_language, whatsapp_params: [...], scheduled_at }
 * Placeholders in subject / message / template values: {first_name} {name} {email} {course} {join_link}.
 */
export const createBroadcast = async (input, userId) => {
  const channels = [...new Set((Array.isArray(input.channels) ? input.channels : String(input.channels || '').split(',')).map((c) => String(c).trim()))].filter((c) =>
    CHANNELS.includes(c)
  );
  if (!channels.length) throw ApiError.badRequest('Choose email, WhatsApp or both.');
  if (channels.includes('email') && !String(input.subject || '').trim()) throw ApiError.badRequest('Email needs a subject.');
  if (!String(input.message || '').trim() && !(channels.length === 1 && channels[0] === 'whatsapp' && input.whatsapp_template)) {
    throw ApiError.badRequest('Write a message.');
  }
  if (channels.includes('email') && !(await isMailConfigured())) throw ApiError.badRequest('Email (SMTP) is not configured. Set it up in Admin > Settings > Email.');
  if (channels.includes('whatsapp') && !(await isWhatsAppConfigured())) throw ApiError.badRequest('WhatsApp is not configured. Set it up in Admin > Settings > WhatsApp.');

  const { label, contacts } = await audienceContacts(input.audience_type, input.audience_id ? Number(input.audience_id) : null);
  const selection = input.selection === 'selected' ? 'selected' : 'all';
  let people = contacts;
  if (selection === 'selected') {
    const keys = new Set((input.recipient_keys || []).map(String));
    people = contacts.filter((c) => keys.has(c.key));
    if (!people.length) throw ApiError.badRequest('Select at least one person.');
  }
  if (!people.length) throw ApiError.badRequest('Nobody matches this audience.');

  let scheduledAt = new Date();
  if (input.scheduled_at) {
    scheduledAt = new Date(input.scheduled_at);
    if (Number.isNaN(scheduledAt.getTime())) throw ApiError.badRequest('The send time is not a valid date.');
    if (scheduledAt < new Date(Date.now() - MIN)) throw ApiError.badRequest('The send time is in the past.');
  }

  const campaign = await MessageCampaign.create({
    kind: 'broadcast',
    audience_type: input.audience_type,
    audience_id: input.audience_type === 'all_students' ? null : Number(input.audience_id),
    audience_label: clip(label, 255),
    selection,
    channels: channels.join(','),
    subject: input.subject ? clip(input.subject, 255) : null,
    message: input.message ? String(input.message).slice(0, 4096) : null,
    whatsapp_template: input.whatsapp_template ? clip(input.whatsapp_template, 120) : null,
    whatsapp_language: input.whatsapp_language ? clip(input.whatsapp_language, 15) : null,
    whatsapp_params: Array.isArray(input.whatsapp_params) ? input.whatsapp_params.map((p) => clip(p, 1000)) : null,
    scheduled_at: scheduledAt,
    status: scheduledAt > new Date(Date.now() + 5000) ? 'scheduled' : 'sending',
    created_by: userId || null
  });

  const recipients = [];
  for (const p of people) {
    recipients.push({
      ...p,
      context: {
        first_name: p.first_name,
        name: p.name,
        email: p.email || '',
        course: label,
        join_link: p.registration_id ? await masterClassJoinLink(p.registration_id) : ''
      }
    });
  }
  await addRecipients(campaign, recipients, { respectEmailOptOut: true });
  await refreshCampaign(campaign.id);
  if (campaign.status === 'sending') kickQueue();
  return campaign.reload();
};

/** Stops a scheduled / running admin message: queued rows are cancelled. */
export const cancelCampaign = async (id) => {
  const campaign = await MessageCampaign.findByPk(id);
  if (!campaign) throw ApiError.notFound('Message not found.');
  await MessageDelivery.update({ status: 'cancelled', error: 'Cancelled by admin' }, { where: { campaign_id: id, status: 'queued' } });
  await campaign.update({ status: 'cancelled', finished_at: new Date() });
  return refreshCampaign(id);
};

/** Puts failed rows (or one row) back in the queue. */
export const retryFailed = async (campaignId, deliveryId = null) => {
  const campaign = await MessageCampaign.findByPk(campaignId);
  if (!campaign) throw ApiError.notFound('Message not found.');
  const where = { campaign_id: campaignId, status: 'failed', ...(deliveryId && { id: deliveryId }) };
  const [n] = await MessageDelivery.update({ status: 'queued', error: null }, { where });
  if (n) {
    if (campaign.status === 'cancelled') await campaign.update({ status: 'sending' });
    await refreshCampaign(campaignId);
    kickQueue();
  }
  return n;
};

/* ------------------------------------------------------------------ WhatsApp delivery reports / opt-outs */

const STATUS_RANK = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };

/** Meta webhook "statuses": sent -> delivered -> read, or failed. */
export const applyWhatsAppStatus = async ({ id, status, timestamp, errors }) => {
  if (!id || !status) return false;
  const delivery = await MessageDelivery.findOne({ where: { provider_message_id: String(id), channel: 'whatsapp' } });
  if (!delivery) return false;
  const at = timestamp ? new Date(Number(timestamp) * 1000) : new Date();
  if (status === 'failed') {
    const e = Array.isArray(errors) && errors[0] ? errors[0] : {};
    await delivery.update({ status: 'failed', error: clip(e.error_data?.details || e.message || e.title || 'WhatsApp could not deliver the message', 500) });
  } else if (STATUS_RANK[status] !== undefined && STATUS_RANK[status] > (STATUS_RANK[delivery.status] ?? 5)) {
    await delivery.update({ status, ...(status === 'delivered' && { delivered_at: at }), ...(status === 'read' && { read_at: at, delivered_at: delivery.delivered_at || at }) });
  } else return false;
  await refreshCampaign(delivery.campaign_id);
  return true;
};

const STOP_WORDS = /^\s*(stop|unsubscribe|stop all|cancel)\s*$/i;
const START_WORDS = /^\s*(start|subscribe|unstop)\s*$/i;

/** Incoming WhatsApp text: STOP opts the number out of WhatsApp messages, START opts it back in. */
export const applyWhatsAppReply = async ({ from, text }) => {
  const phone = normalizePhone(from);
  if (!phone || !text) return null;
  if (STOP_WORDS.test(text)) {
    await MessageOptOut.findOrCreate({ where: { channel: 'whatsapp', address: phone }, defaults: { channel: 'whatsapp', address: phone, reason: 'Replied STOP' } });
    await sendWhatsAppMessage({ to: phone, message: "You won't get WhatsApp updates from Antariksh TV Academy any more. Reply START to get them again." });
    return 'opted_out';
  }
  if (START_WORDS.test(text)) {
    const removed = await MessageOptOut.destroy({ where: { channel: 'whatsapp', address: phone } });
    if (removed) await sendWhatsAppMessage({ to: phone, message: 'Done! You will get class updates on WhatsApp again.' });
    return removed ? 'opted_in' : null;
  }
  return null;
};

export const optOutEmail = async (email, reason = 'Unsubscribe link') => {
  const address = String(email || '').trim().toLowerCase();
  if (!address) return false;
  await MessageOptOut.findOrCreate({ where: { channel: 'email', address }, defaults: { channel: 'email', address, reason } });
  return true;
};

export default {
  AUDIENCE_TYPES,
  EVENTS,
  formatWhen,
  fillPlaceholders,
  automaticText,
  audienceContacts,
  addRecipients,
  refreshCampaign,
  processQueue,
  kickQueue,
  automaticChannels,
  queueMasterClassEvent,
  queueLiveClassEvent,
  planReminders,
  createBroadcast,
  cancelCampaign,
  retryFailed,
  applyWhatsAppStatus,
  applyWhatsAppReply,
  optOutEmail
};
