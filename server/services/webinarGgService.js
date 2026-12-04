import axios from 'axios';
import crypto from 'crypto';
import { getGroupSettings, getSetting, updateSettings } from './settingsService.js';
import ApiError from '../utils/ApiError.js';

/**
 * webinar.gg REST API (https://webinar.gg/docs).
 *   Base URL  https://webinar-api.webinar.gg/api/v1   (setting webinar_gg_api_url)
 *   Auth      Authorization: Bearer <token>            (webinar.gg > Settings > Integrations)
 *
 * Used here:
 *   POST /webinar/            create   { title, date (ISO), duration (minutes), timezone }
 *   GET  /webinar/:id         details
 *   POST /webinar/join-token  personal join token for one attendee (short-lived, a few uses)
 *   webhooks                  webinar.started, webinar.recording.created (see handleWebhook in webhookController)
 *
 * The public docs do not describe editing or deleting a webinar. updateWebinar / deleteWebinar try the usual
 * REST calls and report { ok: false } when webinar.gg refuses, so the caller can tell the admin to do it in
 * the webinar.gg dashboard. Response shapes are read defensively (data / webinar / plain object).
 */

const LOG = '[webinar.gg]';
const PAGE_URL = 'https://webinar.gg/webinar-page';

export const isWebinarGgConfigured = async () => {
  const cfg = await getGroupSettings('meetings');
  return Boolean(cfg.webinar_gg_enabled && cfg.webinar_gg_api_token);
};

const config = async () => {
  const cfg = await getGroupSettings('meetings');
  if (!cfg.webinar_gg_enabled || !cfg.webinar_gg_api_token) {
    throw ApiError.badRequest('webinar.gg is not configured. Add the API token in Admin > Settings > Meetings.');
  }
  return { base: String(cfg.webinar_gg_api_url || 'https://webinar-api.webinar.gg/api/v1').replace(/\/+$/, ''), token: cfg.webinar_gg_api_token };
};

/** The useful object of a webinar.gg answer: { data: {...} }, { webinar: {...} } or the object itself. */
export const unwrap = (body) => {
  let out = body;
  for (let i = 0; i < 3 && out && typeof out === 'object' && !Array.isArray(out); i += 1) {
    const inner = out.data ?? out.webinar ?? out.result;
    if (!inner || typeof inner !== 'object') break;
    out = inner;
  }
  return out || {};
};

const errorText = (error) => {
  const body = error.response?.data;
  const msg = body?.message || body?.error?.message || body?.error || error.message;
  return typeof msg === 'string' ? msg : JSON.stringify(msg);
};

const request = async (method, path, body, { quiet = false } = {}) => {
  const { base, token } = await config();
  try {
    const { data } = await axios({
      method,
      url: `${base}${path}`,
      data: body,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      timeout: 15000
    });
    return data;
  } catch (error) {
    const status = error.response?.status;
    if (!quiet) console.warn(`${LOG} ${method.toUpperCase()} ${path} -> ${status || ''} ${errorText(error)}`);
    const wrapped = new ApiError(status === 401 || status === 403 ? 400 : 502, `webinar.gg: ${errorText(error)}${status === 401 ? ' (check the API token in Admin > Settings > Meetings)' : ''}`);
    wrapped.providerStatus = status;
    throw wrapped;
  }
};

const durationMinutes = (start, end) => Math.max(15, Math.round((new Date(end) - new Date(start)) / 60000));

/** Public page of a webinar (attendees add ?token=...). */
export const pageUrl = (webinar, id) => {
  const url = webinar?.url || webinar?.publicUrl || webinar?.public_url || webinar?.link || webinar?.webinarUrl || webinar?.joinUrl;
  return typeof url === 'string' && /^https:\/\//i.test(url) ? url : `${PAGE_URL}/${encodeURIComponent(id)}`;
};

/**
 * webinar.gg takes the start as wall-clock parts in the webinar's timezone (checked against the live API):
 *   { date: '2027-01-10', time: '07:00', meridiem: 'PM', timezone: 'Asia/Kolkata' }
 * An ISO timestamp is refused ("title, date, time, meridiem are required").
 */
export const startParts = (start, timezone = 'Asia/Kolkata') => {
  const zone = timezone || 'Asia/Kolkata';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true })
      .formatToParts(new Date(start))
      .map((x) => [x.type, x.value])
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, meridiem: String(parts.dayPeriod || '').toUpperCase() === 'PM' ? 'PM' : 'AM', timezone: zone };
};

/** Creates a webinar (cloud recording on: the LMS adds the recording to the course afterwards). Returns { id, url }. */
export const createWebinar = async ({ title, description, start, end, timezone }) => {
  const body = {
    title: String(title).slice(0, 200),
    ...(description && { description: String(description).slice(0, 2000) }),
    ...startParts(start, timezone),
    duration: durationMinutes(start, end),
    recordingEnabled: true
  };
  const webinar = unwrap(await request('post', '/webinar/', body));
  const id = webinar.id ?? webinar._id ?? webinar.webinarId ?? webinar.roomId;
  if (id === undefined || id === null || id === '') throw new ApiError(502, 'webinar.gg created the webinar but did not return its id.');
  return { id: String(id), url: pageUrl(webinar, id) };
};

export const getWebinar = async (id) => unwrap(await request('get', `/webinar/${encodeURIComponent(id)}`));

/** Tries to change title / time. { ok: true } or { ok: false, error } when webinar.gg does not allow it via the API. */
export const updateWebinar = async (id, { title, description, start, end, timezone }) => {
  const body = {
    ...(title && { title: String(title).slice(0, 200) }),
    ...(description !== undefined && { description: String(description || '').slice(0, 2000) }),
    ...(start && startParts(start, timezone)),
    ...(start && end && { duration: durationMinutes(start, end) }),
    ...(!start && timezone && { timezone })
  };
  // webinar.gg edits with PUT (PATCH answers 404); PATCH is kept as a fallback for older API versions.
  for (const method of ['put', 'patch']) {
    try {
      await request(method, `/webinar/${encodeURIComponent(id)}`, body, { quiet: true });
      return { ok: true };
    } catch (error) {
      if (![404, 405, 501].includes(error.providerStatus)) return { ok: false, error: error.message };
    }
  }
  return { ok: false, error: 'webinar.gg does not allow changing a webinar through its API.' };
};

/** Tries to delete a webinar. Never throws. */
export const deleteWebinar = async (id) => {
  try {
    await request('delete', `/webinar/${encodeURIComponent(id)}`, undefined, { quiet: true });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const splitName = (person) => {
  const first = String(person.firstName || person.first_name || '').trim();
  const last = String(person.lastName || person.last_name || '').trim();
  if (first || last) return [first || 'Guest', last];
  const [a, ...rest] = String(person.name || person.email || 'Guest').trim().split(/\s+/);
  return [a, rest.join(' ')];
};

/**
 * Personal join link for one person: { url, expiresAt }. The token is short-lived (minutes) and works a few
 * times only, so this is called when the person clicks "Join", never when a message is sent.
 */
export const joinUrlFor = async (webinarId, person, { host = false, page = null } = {}) => {
  const [firstName, lastName] = splitName(person);
  const answer = unwrap(
    await request('post', '/webinar/join-token', {
      webinarId: String(webinarId),
      firstName,
      lastName,
      email: person.email || '',
      phone: person.phone || '',
      passcode: '',
      ...(host && { role: 'host' })
    })
  );
  const token = answer.token || answer.joinToken || answer.accessToken;
  if (!token) throw new ApiError(502, 'webinar.gg did not return a join token.');
  const base = page || `${PAGE_URL}/${encodeURIComponent(webinarId)}`;
  return { url: `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`, expiresAt: answer.expiresAt || null };
};

/** Checks the token by listing one webinar. */
export const testConnection = async () => {
  await request('get', '/webinar/?page=1&limit=1');
  return { ok: true };
};

/* ------------------------------------------------------------------ webhooks */

/** Secret part of the webhook address. Created on first use and stored in settings. */
export const getWebhookKey = async () => {
  let key = await getSetting('webinar_gg_webhook_key');
  if (!key) {
    key = crypto.randomBytes(24).toString('hex');
    await updateSettings({ webinar_gg_webhook_key: key }, null, 'meetings');
  }
  return key;
};

export const webhookUrl = async () => {
  const api = String((await getSetting('api_url')) || '').replace(/\/+$/, '');
  const base = api ? (api.endsWith('/api/v1') ? api : `${api}/api/v1`) : '<your API address>/api/v1';
  return `${base}/webhooks/webinar-gg?key=${await getWebhookKey()}`;
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * A webhook is trusted when its address carries our secret key, or when webinar.gg signed the body with the
 * signing secret (HMAC-SHA256, hex or base64, with or without a "sha256=" prefix).
 */
export const verifyWebhook = async ({ key, rawBody, headers = {} }) => {
  const stored = await getSetting('webinar_gg_webhook_key');
  if (stored && key && safeEqual(key, stored)) return true;
  const secret = await getSetting('webinar_gg_webhook_secret');
  if (!secret) return false;
  const given = headers['x-webinar-signature'] || headers['x-webinargg-signature'] || headers['x-webhook-signature'] || headers['x-signature'] || headers['webhook-signature'];
  if (!given) return false;
  const value = String(given).replace(/^sha256=/i, '').trim();
  const mac = crypto.createHmac('sha256', secret).update(rawBody);
  const hex = mac.digest('hex');
  const b64 = Buffer.from(hex, 'hex').toString('base64');
  return safeEqual(value.toLowerCase(), hex) || safeEqual(value, b64);
};

/** Normalises a webhook body to { event, webinarId, data }. */
export const parseWebhook = (body) => {
  const event = String(body?.event || body?.type || '').trim();
  const data = body?.data && typeof body.data === 'object' ? body.data : body || {};
  const webinarId = data.webinarId ?? data.webinar_id ?? data.webinar?.id ?? data.id ?? null;
  return { event, webinarId: webinarId === null ? null : String(webinarId), data };
};

/** Recording statuses that mean "still being prepared" (the event also fires when a recording is updated). */
const NOT_READY = /process|pending|progress|queue|encod|upload|start/;

/**
 * From a webinar.recording.created payload: { ready, url, status }. Only an https MP4 link is used
 * (mp4Url, or mainUrl / backupUrl when they point to an .mp4 file); HLS (m3u8) links are ignored.
 */
export const recordingFromWebhook = (data = {}) => {
  const candidates = [data.mp4Url, data.mp4_url, data.mainUrl, data.backupUrl];
  const url = candidates.find((u, i) => typeof u === 'string' && /^https:\/\//i.test(u) && (i < 2 || /\.mp4(\?|$)/i.test(u))) || null;
  const status = String(data.status || '').toLowerCase();
  return { ready: Boolean(url) && !NOT_READY.test(status), url, status };
};

export default {
  isWebinarGgConfigured,
  createWebinar,
  getWebinar,
  updateWebinar,
  deleteWebinar,
  joinUrlFor,
  testConnection,
  webhookUrl,
  getWebhookKey,
  verifyWebhook,
  parseWebhook,
  recordingFromWebhook,
  unwrap,
  pageUrl
};
