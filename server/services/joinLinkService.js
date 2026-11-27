import crypto from 'crypto';
import { getSetting } from './settingsService.js';

/**
 * Personal join links put in emails / WhatsApp messages:
 *   https://<api>/api/v1/join/m<registrationId>-<signature>          master class seat
 *   https://<api>/api/v1/join/l<classId>u<userId>-<signature>        live class of a course
 * The signature (HMAC of the id with JWT_SECRET) makes the link impossible to guess or to change into someone
 * else's. Opening it (controllers/joinController.js) checks the seat / enrollment, then sends the person to
 * Zoom, webinar.gg (a fresh personal token) or the pasted link. A forwarded link only works for the seat owner's
 * name, and the seat can be cancelled at any time.
 *
 * The same scheme signs one-click email unsubscribe links: u<base64url email>-<signature>.
 */

const secret = () => process.env.JWT_SECRET || 'atv_academy_dev_only_secret_change_me';

const sign = (payload, purpose = 'join') =>
  crypto.createHmac('sha256', `${purpose}:${secret()}`).update(payload).digest('base64url').slice(0, 22);

const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Public base of this API, e.g. https://api.antarikshtv.com/api/v1 ('' when API_URL is not set). */
export const apiBase = async () => {
  const api = String((await getSetting('api_url')) || '').trim().replace(/\/+$/, '');
  if (!api) return '';
  return api.endsWith('/api/v1') ? api : `${api}/api/v1`;
};

export const masterClassToken = (registrationId) => {
  const payload = `m${Number(registrationId)}`;
  return `${payload}-${sign(payload)}`;
};

export const liveClassToken = (classId, userId) => {
  const payload = `l${Number(classId)}u${Number(userId)}`;
  return `${payload}-${sign(payload)}`;
};

/** Token -> { kind: 'master_class', registrationId } | { kind: 'live_class', classId, userId } | null. */
export const parseJoinToken = (token) => {
  const m = /^(m(\d{1,18})|l(\d{1,18})u(\d{1,18}))-([A-Za-z0-9_-]{22})$/.exec(String(token || ''));
  if (!m || !safeEqual(m[5], sign(m[1]))) return null;
  return m[2] ? { kind: 'master_class', registrationId: Number(m[2]) } : { kind: 'live_class', classId: Number(m[3]), userId: Number(m[4]) };
};

/** Full join link for a master class seat ('' when API_URL is not set). */
export const masterClassJoinLink = async (registrationId) => {
  const base = await apiBase();
  return base ? `${base}/join/${masterClassToken(registrationId)}` : '';
};

/** Full join link of a live class for one student. Falls back to the student's Live Classes page. */
export const liveClassJoinLink = async (classId, userId) => {
  const base = await apiBase();
  if (base) return `${base}/join/${liveClassToken(classId, userId)}`;
  const front = String((await getSetting('frontend_url')) || '').replace(/\/+$/, '');
  return front ? `${front}/student/live-classes` : '';
};

export const unsubscribeToken = (email) => {
  const payload = `u${Buffer.from(String(email).trim().toLowerCase()).toString('base64url')}`;
  return `${payload}-${sign(payload, 'unsubscribe')}`;
};

export const parseUnsubscribeToken = (token) => {
  const m = /^(u([A-Za-z0-9_-]{1,400}))-([A-Za-z0-9_-]{22})$/.exec(String(token || ''));
  if (!m || !safeEqual(m[3], sign(m[1], 'unsubscribe'))) return null;
  return Buffer.from(m[2], 'base64url').toString('utf8');
};

export const unsubscribeLink = async (email) => {
  const base = await apiBase();
  return base ? `${base}/unsubscribe/${unsubscribeToken(email)}` : '';
};

export default {
  apiBase,
  masterClassToken,
  liveClassToken,
  parseJoinToken,
  masterClassJoinLink,
  liveClassJoinLink,
  unsubscribeToken,
  parseUnsubscribeToken,
  unsubscribeLink
};
