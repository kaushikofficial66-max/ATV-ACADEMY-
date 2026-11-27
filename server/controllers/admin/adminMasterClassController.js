import { successResponse } from '../../utils/apiResponse.js';
import ApiError from '../../utils/ApiError.js';
import { isWooCommerceEnabled, isApiConfigured } from '../../services/woocommerceService.js';
import { recordFile, removeStoredFile } from '../../services/storageService.js';
import { publicUrlFor } from '../../middlewares/upload.js';
import {
  listMasterClasses,
  getMasterClass,
  createMasterClass,
  updateMasterClass,
  deleteMasterClass,
  listRegistrations,
  pushToStore,
  masterClassHostLink
} from '../../services/masterClassService.js';
import { MessageCampaign, MessageDelivery, MasterClassRegistration } from '../../models/index.js';
import { queueMasterClassEvent, automaticChannels } from '../../services/messagingService.js';
import { platformStatus } from '../../services/meetingService.js';

/** Admin > Master classes. See services/masterClassService.js. */

const storeMessage = (store) => {
  switch (store?.action) {
    case 'created':
      return ' A WooCommerce product was created.';
    case 'linked':
      return ' Linked to the existing store product.';
    case 'updated':
      return ' Store product updated.';
    case 'skipped':
      return ' (WooCommerce is not connected, so no store product was created. Add the REST API keys in Admin > Settings > Woocommerce.)';
    case 'error':
      return ` The store product could not be saved: ${store.error}`;
    default:
      return '';
  }
};

const bodyWithImage = (req) => (req.file ? { ...req.body, image_url: publicUrlFor(req.file) } : req.body);

/** GET /admin/master-classes */
export const list = async (req, res) => {
  const store_ready = (await isWooCommerceEnabled()) && (await isApiConfigured());
  return successResponse(res, { data: { master_classes: await listMasterClasses(), store_ready, platforms: await platformStatus(), message_channels: await automaticChannels() } });
};

/** GET /admin/master-classes/:masterClassId */
export const get = async (req, res) => successResponse(res, { data: { master_class: await getMasterClass(req.params.masterClassId) } });

/** POST /admin/master-classes (multipart: image file, or image_url) */
export const create = async (req, res) => {
  const { master_class, store, warning } = await createMasterClass(bodyWithImage(req), req.user.id);
  if (req.file) await recordFile(req.file, { uploadedBy: req.user.id, entityType: 'master_class', entityId: master_class.id });
  return successResponse(res, { statusCode: 201, message: `Master class created.${storeMessage(store)}${warning ? ` ${warning}` : ''}`, data: { master_class, store, warning } });
};

/** PUT /admin/master-classes/:masterClassId */
export const update = async (req, res) => {
  const oldImage = (await getMasterClass(req.params.masterClassId)).image_url;
  const { master_class, store, warning } = await updateMasterClass(req.params.masterClassId, bodyWithImage(req));
  if (req.file) {
    await recordFile(req.file, { uploadedBy: req.user.id, entityType: 'master_class', entityId: master_class.id });
    if (oldImage) await removeStoredFile(oldImage);
  }
  return successResponse(res, { message: `Master class saved.${storeMessage(store)}${warning ? ` ${warning}` : ''}`, data: { master_class, store, warning } });
};

/** DELETE /admin/master-classes/:masterClassId */
export const remove = async (req, res) => {
  await deleteMasterClass(req.params.masterClassId);
  return successResponse(res, { message: 'Master class deleted.' });
};

/** POST /admin/master-classes/:masterClassId/store-product - create / re-push the store product now. */
export const syncStore = async (req, res) => {
  const mc = await getMasterClass(req.params.masterClassId);
  const store = await pushToStore(mc);
  if (store.action === 'skipped') throw ApiError.badRequest('Enable WooCommerce and add REST API keys (Read/Write) in Admin > Settings > Woocommerce first.');
  if (store.action === 'error') throw ApiError.badRequest(`The store product could not be saved: ${store.error}`);
  return successResponse(res, { message: `Store product synced.${storeMessage(store)}`, data: { master_class: await mc.reload(), store } });
};

/** GET /admin/master-classes/:masterClassId/registrations */
export const registrations = async (req, res) =>
  successResponse(res, { data: { registrations: await listRegistrations(req.params.masterClassId) } });

/** GET /admin/master-classes/:masterClassId/host-link - link for the host to start the class. */
export const hostLink = async (req, res) => successResponse(res, { data: await masterClassHostLink(req.params.masterClassId) });

const EVENT_LABELS = {
  mc_confirmed: 'Seat confirmed',
  mc_day_before: '1 day before',
  mc_starting: 'Starting soon (with link)',
  mc_rescheduled: 'New time',
  mc_cancelled: 'Cancelled'
};

/**
 * GET /admin/master-classes/:masterClassId/messages
 * Every message sent to this class's buyers (automatic + admin): rounds with counts, and per seat the latest
 * status of each message on each channel.
 */
export const messages = async (req, res) => {
  const mc = await getMasterClass(req.params.masterClassId);
  const campaigns = await MessageCampaign.findAll({ where: { audience_type: 'master_class', audience_id: mc.id }, order: [['created_at', 'DESC']], limit: 100 });
  const deliveries = campaigns.length
    ? await MessageDelivery.findAll({
        where: { campaign_id: campaigns.map((c) => c.id) },
        attributes: ['id', 'campaign_id', 'channel', 'registration_id', 'to_address', 'status', 'error', 'sent_at', 'delivered_at', 'read_at', 'updated_at'],
        order: [['id', 'ASC']]
      })
    : [];
  const byCampaign = new Map(campaigns.map((c) => [c.id, c]));
  const regs = await MasterClassRegistration.findAll({ where: { master_class_id: mc.id }, order: [['created_at', 'ASC']] });
  const seats = regs.map((r) => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, status: r.status, messages: [] }));
  const seatById = new Map(seats.map((x) => [x.id, x]));
  for (const d of deliveries) {
    const seat = seatById.get(Number(d.registration_id));
    const c = byCampaign.get(d.campaign_id);
    if (!seat || !c) continue;
    seat.messages.push({ id: d.id, campaign_id: c.id, event: c.event || 'broadcast', label: c.kind === 'automatic' ? EVENT_LABELS[c.event] || c.event : c.subject || 'Admin message', channel: d.channel, status: d.status, error: d.error, at: d.read_at || d.delivered_at || d.sent_at || d.updated_at });
  }
  return successResponse(res, {
    data: {
      channels: await automaticChannels(),
      rounds: campaigns.map((c) => ({ id: c.id, kind: c.kind, event: c.event, label: c.kind === 'automatic' ? EVENT_LABELS[c.event] || c.event : c.subject || 'Admin message', channels: c.channels, status: c.status, total: c.total_count, sent: c.sent_count, failed: c.failed_count, skipped: c.skipped_count, at: c.scheduled_at })),
      seats
    }
  });
};

/**
 * POST /admin/master-classes/:masterClassId/messages { event: mc_confirmed | mc_day_before | mc_starting, registration_id? }
 * Sends that message again now - to one seat or to every registered seat.
 */
export const sendMessage = async (req, res) => {
  const mc = await getMasterClass(req.params.masterClassId);
  const event = String(req.body.event || '');
  if (!['mc_confirmed', 'mc_day_before', 'mc_starting'].includes(event)) throw ApiError.badRequest('event must be mc_confirmed, mc_day_before or mc_starting.');
  let registrations = null;
  if (req.body.registration_id) {
    const reg = await MasterClassRegistration.findOne({ where: { id: req.body.registration_id, master_class_id: mc.id } });
    if (!reg) throw ApiError.notFound('Seat not found.');
    if (reg.status !== 'registered') throw ApiError.badRequest('This seat is cancelled or refunded.');
    registrations = [reg];
  }
  const result = await queueMasterClassEvent(mc, event, { registrations, force: true });
  if (!result.queued) throw ApiError.badRequest(result.reason || 'Nothing to send.');
  return successResponse(res, { message: `"${EVENT_LABELS[event]}" queued: ${result.queued} message(s) (email / WhatsApp).`, data: result });
};
