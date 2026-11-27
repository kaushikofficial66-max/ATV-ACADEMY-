import { Op } from 'sequelize';
import { MessageCampaign, MessageDelivery, MessageOptOut, Course, StorePlan, MasterClass, User } from '../../models/index.js';
import { successResponse } from '../../utils/apiResponse.js';
import ApiError from '../../utils/ApiError.js';
import { getPagination } from '../../utils/pagination.js';
import { isMailConfigured, sendBrandedMessage } from '../../services/mailService.js';
import { isWhatsAppConfigured, listTemplates, sendWhatsAppMessage, templateMessage, normalizePhone } from '../../services/whatsappService.js';
import { getSetting } from '../../services/settingsService.js';
import { audienceContacts, createBroadcast, cancelCampaign, retryFailed, fillPlaceholders } from '../../services/messagingService.js';

/** Admin > Communications: email + WhatsApp messages to students. See services/messagingService.js. */

/** GET /admin/messages/options - what can be picked in the composer. */
export const options = async (req, res) => {
  const [courses, plans, classes] = await Promise.all([
    Course.findAll({ attributes: ['id', 'title', 'status'], order: [['title', 'ASC']] }),
    StorePlan.findAll({ attributes: ['id', 'name', 'status'], order: [['sort_order', 'ASC'], ['name', 'ASC']] }),
    MasterClass.findAll({ attributes: ['id', 'title', 'start_at', 'status'], order: [['start_at', 'DESC']], limit: 100 })
  ]);
  return successResponse(res, {
    data: {
      courses,
      store_plans: plans,
      master_classes: classes,
      channels: { email: await isMailConfigured(), whatsapp: await isWhatsAppConfigured() },
      has_business_account: Boolean(await getSetting('whatsapp_business_account_id'))
    }
  });
};

/** GET /admin/messages/audience?audience_type=course&audience_id=3 - the people of an audience. */
export const audience = async (req, res) => {
  const { label, contacts } = await audienceContacts(String(req.query.audience_type || ''), req.query.audience_id ? Number(req.query.audience_id) : null);
  const country = (await getSetting('whatsapp_default_country_code')) || '91';
  const phones = contacts.map((c) => normalizePhone(c.phone, country)).filter(Boolean);
  const emails = contacts.map((c) => String(c.email || '').toLowerCase()).filter(Boolean);
  const out = await MessageOptOut.findAll({
    where: { [Op.or]: [{ channel: 'whatsapp', address: { [Op.in]: phones.length ? phones : [''] } }, { channel: 'email', address: { [Op.in]: emails.length ? emails : [''] } }] }
  });
  const blocked = new Set(out.map((o) => `${o.channel}:${o.address}`));
  const people = contacts.map((c) => ({
    ...c,
    whatsapp_opted_out: blocked.has(`whatsapp:${normalizePhone(c.phone, country)}`),
    email_opted_out: blocked.has(`email:${String(c.email || '').toLowerCase()}`)
  }));
  return successResponse(res, {
    data: {
      label,
      contacts: people,
      counts: { total: people.length, email: people.filter((p) => p.email && !p.email_opted_out).length, whatsapp: people.filter((p) => p.phone && !p.whatsapp_opted_out).length }
    }
  });
};

/** GET /admin/messages/templates - approved WhatsApp templates. */
export const templates = async (req, res) => {
  try {
    return successResponse(res, { data: { templates: await listTemplates() } });
  } catch (error) {
    throw ApiError.badRequest(`Could not load WhatsApp templates: ${error.message}`);
  }
};

/** POST /admin/messages - send now or schedule (see createBroadcast for the body). */
export const create = async (req, res) => {
  const campaign = await createBroadcast(req.body, req.user.id);
  const later = campaign.status === 'scheduled';
  return successResponse(res, {
    statusCode: 201,
    message: later
      ? `Scheduled for ${new Date(campaign.scheduled_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST to ${campaign.total_count} message(s).`
      : `Sending ${campaign.total_count - campaign.skipped_count} message(s)${campaign.skipped_count ? ` (${campaign.skipped_count} skipped: no address or unsubscribed)` : ''}. Follow the progress below.`,
    data: { campaign }
  });
};

/** POST /admin/messages/test - sends the message to the logged-in admin (email and / or WhatsApp). */
export const test = async (req, res) => {
  const channels = Array.isArray(req.body.channels) ? req.body.channels : [];
  if (!channels.length) throw ApiError.badRequest('Choose a channel.');
  const me = await User.findByPk(req.user.id, { attributes: ['first_name', 'last_name', 'email', 'phone'] });
  const ctx = { first_name: me.first_name, name: [me.first_name, me.last_name].filter(Boolean).join(' '), email: me.email, course: 'Sample course', join_link: 'https://example.com/your-join-link' };
  const results = {};
  if (channels.includes('email')) {
    const r = await sendBrandedMessage({ to: me.email, subject: `[Test] ${fillPlaceholders(req.body.subject || 'Message', ctx)}`, message: fillPlaceholders(req.body.message || '', ctx) });
    results.email = r.sent ? `sent to ${me.email}` : `failed: ${r.error}`;
  }
  if (channels.includes('whatsapp')) {
    const phone = req.body.test_phone || me.phone;
    if (!phone) results.whatsapp = 'failed: add a phone number to your profile, or enter one for the test';
    else {
      const r = req.body.whatsapp_template
        ? await sendWhatsAppMessage({ to: phone, template: templateMessage(req.body.whatsapp_template, req.body.whatsapp_language, (req.body.whatsapp_params || []).map((p) => fillPlaceholders(p, ctx))) })
        : await sendWhatsAppMessage({ to: phone, message: fillPlaceholders(`${req.body.subject ? `*${req.body.subject}*\n\n` : ''}${req.body.message || ''}`, ctx) });
      results.whatsapp = r.sent ? `sent to ${phone}` : `failed: ${r.error}`;
    }
  }
  const summary = `Test ${Object.entries(results).map(([k, v]) => `${k} ${v}`).join('; ')}.`;
  if (Object.values(results).some((v) => v.startsWith('failed'))) throw new ApiError(502, summary);
  return successResponse(res, { message: summary, data: { results } });
};

/** GET /admin/messages?kind=broadcast|automatic&status= - message history. */
export const list = async (req, res) => {
  const { limit, offset, meta } = getPagination(req.query, 20);
  const where = {};
  if (req.query.kind) where.kind = req.query.kind;
  if (req.query.status) where.status = req.query.status;
  if (req.query.search) where[Op.or] = [{ subject: { [Op.like]: `%${req.query.search}%` } }, { audience_label: { [Op.like]: `%${req.query.search}%` } }];
  const { count, rows } = await MessageCampaign.findAndCountAll({
    where,
    include: [{ model: User, as: 'creator', attributes: ['id', 'first_name', 'last_name'] }],
    order: [['created_at', 'DESC']],
    limit,
    offset
  });
  return successResponse(res, { data: { campaigns: rows }, meta: meta(count) });
};

/** GET /admin/messages/:campaignId?status= - one message with its per-person report. */
export const get = async (req, res) => {
  const campaign = await MessageCampaign.findByPk(req.params.campaignId, { include: [{ model: User, as: 'creator', attributes: ['id', 'first_name', 'last_name'] }] });
  if (!campaign) throw ApiError.notFound('Message not found.');
  const { limit, offset, meta } = getPagination(req.query, 50);
  const where = { campaign_id: campaign.id, ...(req.query.status && { status: req.query.status }) };
  const { count, rows } = await MessageDelivery.findAndCountAll({
    where,
    attributes: { exclude: ['context', 'dedupe_key'] },
    order: [['id', 'ASC']],
    limit,
    offset
  });
  return successResponse(res, { data: { campaign, deliveries: rows }, meta: meta(count) });
};

/** POST /admin/messages/:campaignId/cancel */
export const cancel = async (req, res) => successResponse(res, { message: 'Stopped. Messages not sent yet were cancelled.', data: { campaign: await cancelCampaign(req.params.campaignId) } });

/** POST /admin/messages/:campaignId/retry { delivery_id? } */
export const retry = async (req, res) => {
  const n = await retryFailed(req.params.campaignId, req.body.delivery_id ? Number(req.body.delivery_id) : null);
  return successResponse(res, { message: n ? `${n} message(s) will be sent again.` : 'Nothing to retry.', data: { retried: n } });
};

export default { options, audience, templates, create, test, list, get, cancel, retry };
