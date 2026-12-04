import { Op, fn } from 'sequelize';
import { MasterClass, MasterClassRegistration } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { uniqueSlug, toMoney } from '../utils/helpers.js';
import { absoluteImageUrl } from './woocommerceProductService.js';
import { notifyAdmins } from './notificationService.js';
import { resolveChoice, createRoom, updateRoom, deleteRoom, hostUrlFor, roomOfMasterClass, PROVIDER_LABELS } from './meetingService.js';
import { queueMasterClassEvent } from './messagingService.js';
import { isWooCommerceEnabled, isApiConfigured, findProductBySku, createProduct, updateProduct, trashProduct, buildBuyUrl } from './woocommerceService.js';
import crypto from 'crypto';
import axios from 'axios';
import { getSetting } from './settingsService.js';
import { issueAndSendMasterClassInvoice, stateName } from './invoiceService.js';

/**
 * Master classes: admin-managed paid live events. The LMS owns the content and price and
 * PUSHES them to a WooCommerce product (SKU atv-masterclass-<id>) on every save.
 * Published -> product published; draft / cancelled -> product draft.
 */

const LOG = '[Master Classes]';

/**
 * Tells the website to drop its cached master-class list so an admin's change shows at once.
 * Best effort and never throws: the website also refreshes by itself every few minutes.
 */
export const refreshSiteCache = async () => {
  try {
    const secret = await getSetting('atv_site_webhook_secret');
    const store = String((await getSetting('woocommerce_url')) || '').replace(/\/+$/, '');
    if (!secret || !store) return;
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = crypto.createHmac('sha256', secret).update(`${ts}\n/master-classes/refresh\n`).digest('hex');
    await axios.post(`${store}/wp-json/atv/v1/master-classes/refresh`, {}, { timeout: 5000, headers: { 'X-ATV-Timestamp': ts, 'X-ATV-Signature': signature } });
  } catch (error) {
    console.warn(`${LOG} website cache refresh skipped: ${error.response?.status || error.message}`);
  }
};
const skuFor = (id) => `atv-masterclass-${id}`;
const clip = (value, max) => String(value ?? '').slice(0, max);
const storeReady = async () => (await isWooCommerceEnabled()) && (await isApiConfigured());

const EDITABLE = ['title', 'short_description', 'content', 'image_url', 'timezone', 'join_url', 'status', 'meeting_provider', 'meeting_type'];
const toFlag = (v) => v === true || v === 'true' || v === 1 || v === '1' || v === 'on';

const parseDate = (value, label, required) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw ApiError.badRequest(`${label} is required.`);
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw ApiError.badRequest(`${label} is not a valid date.`);
  return date;
};

const parsePrice = (value, label) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw ApiError.badRequest(`${label} must be a positive number.`);
  return toMoney(n);
};

/** Validates the admin payload into model fields. `existing` = current row on update (partial updates allowed). */
const buildFields = (body, existing = null) => {
  const fields = {};
  for (const key of EDITABLE) if (body[key] !== undefined) fields[key] = body[key] === '' ? null : body[key];

  if (!existing || body.title !== undefined) {
    const title = String(fields.title ?? '').trim();
    if (!title) throw ApiError.badRequest('Title is required.');
    fields.title = title.slice(0, 255);
  }
  if (fields.status && !['draft', 'published', 'cancelled'].includes(fields.status)) throw ApiError.badRequest('Invalid status.');
  if (fields.short_description) fields.short_description = clip(fields.short_description, 500);
  if (fields.timezone === null) delete fields.timezone;

  if (!existing || body.start_at !== undefined) fields.start_at = parseDate(body.start_at, 'Start date and time', true);
  if (body.end_at !== undefined) fields.end_at = parseDate(body.end_at, 'End date and time', false);
  const start = fields.start_at ?? existing?.start_at;
  const end = fields.end_at !== undefined ? fields.end_at : existing?.end_at;
  if (start && end && new Date(end) <= new Date(start)) throw ApiError.badRequest('End time must be after the start time.');

  if (!existing || body.price !== undefined) fields.price = parsePrice(body.price, 'Price') ?? 0;
  if (body.discount_price !== undefined) fields.discount_price = parsePrice(body.discount_price, 'Sale price');
  const price = fields.price ?? Number(existing?.price);
  const sale = fields.discount_price !== undefined ? fields.discount_price : existing?.discount_price;
  if (sale !== null && sale !== undefined && Number(sale) >= price) throw ApiError.badRequest('Sale price must be lower than the price.');

  for (const key of ['remind_day_before', 'remind_before_start']) if (body[key] !== undefined && body[key] !== '') fields[key] = toFlag(body[key]);
  if (body.remind_minutes !== undefined && body.remind_minutes !== '') {
    const m = Number(body.remind_minutes);
    if (!Number.isInteger(m) || m < 1 || m > 720) throw ApiError.badRequest('Reminder minutes must be a whole number from 1 to 720.');
    fields.remind_minutes = m;
  }
  if (fields.meeting_provider && !['zoom', 'webinar_gg', 'manual'].includes(fields.meeting_provider)) throw ApiError.badRequest('Platform must be zoom, webinar_gg or manual.');
  if (fields.meeting_type && !['meeting', 'webinar'].includes(fields.meeting_type)) throw ApiError.badRequest('Type must be meeting or webinar.');

  if (body.capacity !== undefined) {
    const cap = body.capacity === '' || body.capacity === null ? null : Number(body.capacity);
    if (cap !== null && (!Number.isInteger(cap) || cap < 1)) throw ApiError.badRequest('Capacity must be a whole number of 1 or more.');
    fields.capacity = cap;
  }
  return fields;
};

export const formatWhen = (mc) => {
  const zone = mc.timezone || 'Asia/Kolkata';
  const start = new Date(mc.start_at).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: zone });
  return zone === 'Asia/Kolkata' ? `${start} IST` : `${start} (${zone})`;
};

const productDescription = (mc) => `<p><strong>Date &amp; time:</strong> ${formatWhen(mc)}</p>${mc.content || mc.short_description || ''}`;

const productPayload = async (mc) => {
  const price = Number(mc.price) || 0;
  const sale = mc.discount_price !== null && Number(mc.discount_price) < price ? Number(mc.discount_price) : null;
  const image = await absoluteImageUrl(mc.image_url);
  return {
    name: mc.title,
    status: mc.status === 'published' ? 'publish' : 'draft',
    regular_price: price.toFixed(2),
    sale_price: sale !== null ? sale.toFixed(2) : '',
    short_description: mc.short_description || '',
    description: productDescription(mc),
    ...(image && { images: [{ src: image }] })
  };
};

const applyProduct = (product) => ({
  woocommerce_product_id: product.id,
  woocommerce_product_status: clip(product.status, 20) || null,
  woocommerce_product_url: clip(product.permalink, 500) || null,
  woocommerce_sync_error: null
});

const isImageError = (error) => /image/i.test(`${error.wcCode} ${error.message}`);

/**
 * Creates the store product on first call, otherwise pushes the current title / price / content / status.
 * Never throws for store problems: the message is stored in woocommerce_sync_error and returned.
 */
export const pushToStore = async (mc) => {
  if (!(await storeReady())) return { action: 'skipped', reason: 'store_not_configured' };
  try {
    let product;
    if (mc.woocommerce_product_id) {
      const payload = await productPayload(mc);
      try {
        product = await updateProduct(mc.woocommerce_product_id, payload);
      } catch (error) {
        if (!payload.images || !isImageError(error)) throw error;
        delete payload.images; // the store could not download the image - save without it
        product = await updateProduct(mc.woocommerce_product_id, payload);
      }
      await mc.update(applyProduct(product));
      return { action: 'updated', product_id: product.id };
    }

    product = await findProductBySku(skuFor(mc.id)); // retry-safe: re-link a product from an earlier attempt
    let action = 'linked';
    if (!product) {
      const payload = {
        ...(await productPayload(mc)),
        type: 'simple',
        virtual: true,
        sku: skuFor(mc.id),
        meta_data: [{ key: '_atv_master_class_id', value: String(mc.id) }]
      };
      try {
        product = await createProduct(payload);
      } catch (error) {
        if (!payload.images || !isImageError(error)) throw error;
        delete payload.images;
        product = await createProduct(payload);
      }
      action = 'created';
    }
    await mc.update(applyProduct(product));
    console.log(`${LOG} master_class=${mc.id} product=${product.id} ${action}`);
    return { action, product_id: product.id };
  } catch (error) {
    await mc.update({ woocommerce_sync_error: clip(`Store sync failed: ${error.message}`, 500) });
    console.error(`${LOG} master_class=${mc.id} ${error.message}`);
    return { action: 'error', error: error.message };
  }
};

const withCounts = async (rows) => {
  const ids = rows.map((r) => r.id);
  const counts = ids.length
    ? await MasterClassRegistration.findAll({
        where: { master_class_id: { [Op.in]: ids }, status: 'registered' },
        attributes: ['master_class_id', [fn('COUNT', '*'), 'n']],
        group: ['master_class_id'],
        raw: true
      })
    : [];
  const byId = new Map(counts.map((c) => [Number(c.master_class_id), Number(c.n)]));
  return rows.map((r) => ({ ...r.toJSON(), registrations_count: byId.get(Number(r.id)) || 0 }));
};

export const listMasterClasses = async () => withCounts(await MasterClass.findAll({ order: [['start_at', 'DESC']] }));

export const getMasterClass = async (id) => {
  const mc = await MasterClass.findByPk(id);
  if (!mc) throw ApiError.notFound('Master class not found.');
  return mc;
};

/* ------------------------------------------------------------------ meeting room (Zoom / webinar.gg / own link) */

const endOf = (mc) => (mc.end_at ? new Date(mc.end_at) : new Date(new Date(mc.start_at).getTime() + 2 * 60 * 60 * 1000));

/**
 * Makes sure a Zoom / webinar.gg class has its room. Never throws: a platform problem is stored in meeting_error
 * and returned as a warning (the class itself is saved).
 */
const ensureRoom = async (mc) => {
  if (mc.meeting_provider === 'manual' || mc.meeting_id || mc.status === 'cancelled') return null;
  try {
    const room = await createRoom(
      { provider: mc.meeting_provider, type: mc.meeting_type },
      { title: mc.title, description: mc.short_description, start: mc.start_at, end: endOf(mc), timezone: mc.timezone }
    );
    await mc.update({ meeting_id: room.id, join_url: clip(room.joinUrl, 500) || null, host_url: room.hostUrl, meeting_error: null });
    return null;
  } catch (error) {
    await mc.update({ meeting_error: clip(error.message, 500) });
    return `The ${PROVIDER_LABELS[mc.meeting_provider]} room could not be created: ${error.message}`;
  }
};

/** Validates the platform choice of a new / changed class (manual needs a pasted link). */
const choosePlatform = async (fields, existing = null) => {
  const provider = fields.meeting_provider || existing?.meeting_provider || null;
  const joinUrl = fields.join_url !== undefined ? fields.join_url : existing?.join_url;
  const choice = await resolveChoice({ provider: provider || (joinUrl ? 'manual' : null), type: fields.meeting_type || existing?.meeting_type || 'webinar', joinUrl, requireLink: false });
  fields.meeting_provider = choice.provider;
  fields.meeting_type = choice.type;
  // The links of a Zoom / webinar.gg room come from the platform, not from the form.
  if (choice.provider !== 'manual') delete fields.join_url;
};

export const createMasterClass = async (body, userId) => {
  const fields = buildFields(body);
  await choosePlatform(fields);
  const mc = await MasterClass.create({ ...fields, slug: await uniqueSlug(MasterClass, body.slug || fields.title), created_by: userId || null });
  const warning = await ensureRoom(mc);
  const store = await pushToStore(mc);
  refreshSiteCache();
  return { master_class: await mc.reload(), store, warning };
};

export const updateMasterClass = async (id, body) => {
  const mc = await getMasterClass(id);
  const fields = buildFields(body, mc);
  if (body.slug) fields.slug = await uniqueSlug(MasterClass, body.slug, mc.id);
  if (fields.meeting_provider !== undefined || fields.meeting_type !== undefined || fields.join_url !== undefined) await choosePlatform(fields, mc);

  const before = { start: new Date(mc.start_at).getTime(), end: endOf(mc).getTime(), title: mc.title, status: mc.status, room: roomOfMasterClass(mc) };
  const platformChanged = (fields.meeting_provider && fields.meeting_provider !== mc.meeting_provider) || (fields.meeting_type && fields.meeting_type !== mc.meeting_type && mc.meeting_provider === 'zoom');
  await mc.update(fields);

  const warnings = [];
  const moved = new Date(mc.start_at).getTime() !== before.start;
  if (platformChanged && before.room.id) {
    const removed = await deleteRoom(before.room);
    if (!removed.ok) warnings.push(`The old ${PROVIDER_LABELS[before.room.provider]} room could not be deleted (${removed.error}); delete it in its dashboard.`);
    await mc.update({ meeting_id: null, host_url: null, ...(mc.meeting_provider !== 'manual' && { join_url: null }) });
  }
  if (mc.status === 'cancelled' && before.status !== 'cancelled') {
    if (mc.meeting_id) {
      const removed = await deleteRoom(roomOfMasterClass(mc));
      if (!removed.ok) warnings.push(`The ${PROVIDER_LABELS[mc.meeting_provider]} room could not be deleted (${removed.error}).`);
    }
    if (new Date(mc.start_at) > new Date()) await queueMasterClassEvent(mc, 'mc_cancelled').catch((e) => console.error(`${LOG} cancel messages: ${e.message}`));
  } else if (mc.status !== 'cancelled') {
    if (!platformChanged && mc.meeting_id && (moved || endOf(mc).getTime() !== before.end || mc.title !== before.title)) {
      const pushed = await updateRoom(roomOfMasterClass(mc), { title: mc.title, start: mc.start_at, end: endOf(mc), timezone: mc.timezone });
      if (!pushed.ok) warnings.push(`${PROVIDER_LABELS[mc.meeting_provider]} could not be updated automatically (${pushed.error}); change it in its dashboard too.`);
    }
    const roomWarning = await ensureRoom(mc);
    if (roomWarning) warnings.push(roomWarning);
    if (moved && mc.status === 'published' && new Date(mc.start_at) > new Date()) {
      await queueMasterClassEvent(mc, 'mc_rescheduled').catch((e) => console.error(`${LOG} reschedule messages: ${e.message}`));
    }
  }

  const store = await pushToStore(mc);
  refreshSiteCache();
  return { master_class: await mc.reload(), store, warning: warnings.join(' ') || null };
};

/** Host link of the class room (Zoom: a fresh start link; webinar.gg: its page, opened signed in). */
export const masterClassHostLink = async (id) => {
  const mc = await getMasterClass(id);
  const room = roomOfMasterClass(mc);
  const host = await hostUrlFor(room);
  if (!host.url) throw ApiError.badRequest('This class has no meeting room or link yet.');
  if (host.refreshed && host.url !== mc.host_url) await mc.update({ host_url: host.url });
  return { url: host.url, provider: room.provider };
};

/** Deleting is blocked once someone has bought a seat - cancel it instead. */
export const deleteMasterClass = async (id) => {
  const mc = await getMasterClass(id);
  const seats = await MasterClassRegistration.count({ where: { master_class_id: mc.id } });
  if (seats) throw ApiError.conflict(`${seats} registration(s) exist. Set the status to Cancelled instead of deleting.`);
  if (mc.meeting_id) await deleteRoom(roomOfMasterClass(mc));
  if (mc.woocommerce_product_id && (await storeReady())) {
    try {
      await trashProduct(mc.woocommerce_product_id);
    } catch (error) {
      console.error(`${LOG} could not trash product ${mc.woocommerce_product_id}: ${error.message}`);
    }
  }
  await mc.destroy();
  refreshSiteCache();
};

export const listRegistrations = async (id) => {
  await getMasterClass(id);
  return MasterClassRegistration.findAll({ where: { master_class_id: id }, order: [['created_at', 'DESC']] });
};

/* ------------------------------------------------------------------ purchases */

const REVERSED_STATUS = { refunded: 'refunded', cancelled: 'cancelled', failed: 'cancelled', trash: 'cancelled' };

/**
 * "You're in" by email + WhatsApp, with the personal join link (services/messagingService.js). Queued once per
 * seat (dedupe key), so webhook retries and reconcile runs never send it twice.
 */
const sendConfirmation = async (mc, registration) => {
  try {
    const result = await queueMasterClassEvent(mc, 'mc_confirmed', { registrations: [registration] });
    if (result.queued || result.campaign_id) await registration.update({ confirmation_sent_at: new Date() });
    else if (result.reason) console.warn(`${LOG} confirmation for ${registration.email} not sent: ${result.reason}`);
    return Boolean(result.queued);
  } catch (error) {
    console.error(`${LOG} confirmation to ${registration.email} failed: ${error.message}`);
    return false;
  }
};

/**
 * Applies the master-class lines of a WooCommerce order (parsed by woocommerceSyncService.parseWcOrder).
 * Paid -> one registration per (master class, buyer email) and a confirmation email (once).
 * Refunded / cancelled / failed -> the registration for that order is marked so the seat is freed.
 * Idempotent: webhook retries and reconcile runs never duplicate a seat or an email.
 * Returns { lineIds, registrations } - lineIds are the order lines that belong to master classes.
 */
export const syncMasterClassLines = async (wcOrder, isPaid) => {
  const ids = [...new Set(wcOrder.lineItems.flatMap((li) => [li.productId, li.variationId]).filter(Boolean))];
  const result = { lineIds: [], registrations: [] };
  if (!ids.length) return result;
  const classes = await MasterClass.findAll({ where: { woocommerce_product_id: { [Op.in]: ids } } });
  if (!classes.length) return result;
  const byProduct = new Map(classes.map((c) => [Number(c.woocommerce_product_id), c]));
  const externalId = String(wcOrder.id);
  const name = [wcOrder.firstName, wcOrder.lastName].filter(Boolean).join(' ') || null;
  // Order number + billing place for the GST invoice (only overwritten when the order carries them)
  const billing = {
    ...(wcOrder.number && { order_number: clip(wcOrder.number, 100) }),
    ...(wcOrder.billingStateCode && { billing_state_code: wcOrder.billingStateCode, billing_state: stateName(wcOrder.billingStateCode) }),
    ...(wcOrder.billingCity && { billing_city: wcOrder.billingCity }),
    ...(wcOrder.billingPostcode && { billing_postcode: wcOrder.billingPostcode })
  };

  for (const line of wcOrder.lineItems) {
    const mc = byProduct.get(line.productId) || byProduct.get(line.variationId);
    if (!mc) continue;
    result.lineIds.push(line.id);

    if (isPaid) {
      if (!wcOrder.email) {
        await notifyAdmins({
          title: 'Master class order needs attention',
          message: `Paid WooCommerce order #${wcOrder.number} for "${mc.title}" has no billing email, so no seat could be registered.`,
          type: 'admin_master_class',
          reference_type: 'woocommerce_order',
          reference_id: wcOrder.id
        });
        continue;
      }
      let registration = await MasterClassRegistration.findOne({ where: { master_class_id: mc.id, email: wcOrder.email } });
      let created = false;
      if (!registration) {
        const taken = await MasterClassRegistration.count({ where: { master_class_id: mc.id, status: 'registered' } });
        try {
          registration = await MasterClassRegistration.create({
            master_class_id: mc.id,
            email: wcOrder.email,
            name,
            phone: wcOrder.phone,
            external_order_id: externalId,
            amount_paid: line.total,
            status: 'registered',
            ...billing
          });
          created = true;
        } catch (error) {
          if (error.name !== 'SequelizeUniqueConstraintError') throw error;
          registration = await MasterClassRegistration.findOne({ where: { master_class_id: mc.id, email: wcOrder.email } }); // concurrent delivery
        }
        if (created && mc.capacity && taken >= mc.capacity) {
          await notifyAdmins({
            title: 'Master class is over capacity',
            message: `"${mc.title}" now has ${taken + 1} paid registrations for ${mc.capacity} seats. Consider closing sales or refunding.`,
            type: 'admin_master_class',
            reference_type: 'master_class',
            reference_id: mc.id
          });
        }
      } else if (registration.status !== 'registered') {
        await registration.update({ status: 'registered', external_order_id: externalId, amount_paid: line.total, ...billing }); // order re-opened
      } else if (!registration.invoice_number && registration.external_order_id === externalId) {
        await registration.update(billing); // same order synced again: keep the billing place current until invoiced
      }
      if (registration && !registration.confirmation_sent_at) await sendConfirmation(mc, registration);
      // GST invoice by email, once per seat. Seats booked before invoices existed are not invoiced on a re-sync;
      // a seat whose invoice was numbered but not sent (mail problem) is retried on the next sync of the order.
      if (registration && (created || (registration.invoice_number && !registration.invoice_sent_at))) await issueAndSendMasterClassInvoice(registration.id);
      if (registration) result.registrations.push(registration.id);
      if (created) console.log(`${LOG} master_class=${mc.id} registered ${wcOrder.email} order=${externalId}`);
    } else if (REVERSED_STATUS[wcOrder.status]) {
      const [changed] = await MasterClassRegistration.update(
        { status: REVERSED_STATUS[wcOrder.status] },
        { where: { master_class_id: mc.id, external_order_id: externalId, status: 'registered' } }
      );
      if (changed) console.log(`${LOG} master_class=${mc.id} order=${externalId} seat released (${wcOrder.status})`);
    }
  }
  return result;
};

/* ------------------------------------------------------------------ public feed (antarikshtv.com) */

const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

const absoluteUrl = async (url) => {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  const api = String((await getSetting('api_url')) || '').replace(/\/+$/, '');
  return api && url.startsWith('/') ? `${api}${url}` : url;
};

/** What the website may see. Never includes join_url (that is only emailed to paying buyers). */
const toFeedItem = async (mc, taken) => {
  const price = Number(mc.price) || 0;
  const sale = mc.discount_price !== null && Number(mc.discount_price) < price ? Number(mc.discount_price) : null;
  const seatsLeft = mc.capacity ? Math.max(0, mc.capacity - taken) : null;
  const end = mc.end_at ? new Date(mc.end_at) : new Date(new Date(mc.start_at).getTime() + DEFAULT_DURATION_MS);
  return {
    id: mc.id,
    slug: mc.slug,
    title: mc.title,
    short_description: mc.short_description,
    content: mc.content,
    image_url: await absoluteUrl(mc.image_url),
    start_at: mc.start_at,
    end_at: mc.end_at,
    timezone: mc.timezone,
    when_label: formatWhen(mc),
    price,
    sale_price: sale,
    final_price: sale ?? price,
    capacity: mc.capacity,
    seats_left: seatsLeft,
    sold_out: seatsLeft === 0,
    is_past: end < new Date(),
    product_id: mc.woocommerce_product_id,
    product_url: mc.woocommerce_product_url,
    buy_url: mc.woocommerce_product_id ? await buildBuyUrl(mc.woocommerce_product_id) : null
  };
};

/** Published master classes. Upcoming / running only unless `past` is true. Soonest first. */
export const publicFeed = async ({ past = false } = {}) => {
  const rows = await MasterClass.findAll({ where: { status: 'published' }, order: [['start_at', 'ASC']] });
  const counts = await withCounts(rows);
  const taken = new Map(counts.map((c) => [Number(c.id), c.registrations_count]));
  const items = await Promise.all(rows.map((mc) => toFeedItem(mc, taken.get(Number(mc.id)) || 0)));
  return past ? items : items.filter((i) => !i.is_past);
};

export const publicFeedItem = async (slug) => {
  const mc = await MasterClass.findOne({ where: { slug: String(slug), status: 'published' } });
  if (!mc) throw ApiError.notFound('Master class not found.');
  const taken = await MasterClassRegistration.count({ where: { master_class_id: mc.id, status: 'registered' } });
  return toFeedItem(mc, taken);
};
