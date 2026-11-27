import { LiveClass, MasterClass, MasterClassRegistration, User } from '../models/index.js';
import { getSetting } from '../services/settingsService.js';
import { getAccessEnrollment } from '../services/accessService.js';
import { joinWindow, recordLiveClassJoin } from '../services/liveClassService.js';
import { joinUrlFor, roomOfLiveClass, roomOfMasterClass } from '../services/meetingService.js';
import { parseJoinToken, parseUnsubscribeToken } from '../services/joinLinkService.js';
import { formatWhen, optOutEmail } from '../services/messagingService.js';

/**
 * Personal join links from reminder emails / WhatsApp messages (services/joinLinkService.js) and the
 * one-click unsubscribe link of admin emails. Public: the signed token is the proof.
 *   GET /api/v1/join/:token          -> redirect to Zoom / webinar.gg / the class link, or a short info page
 *   GET /api/v1/unsubscribe/:token   -> info page with a confirm button
 *   POST /api/v1/unsubscribe/:token  -> opts the address out of admin emails
 */

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = async (res, status, title, body) => {
  const site = (await getSetting('site_name')) || 'ATV Academy';
  res
    .status(status)
    .set('Cache-Control', 'no-store')
    .type('html')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | ${esc(site)}</title>` +
        '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f4f5f7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2933;padding:16px;box-sizing:border-box}' +
        'main{max-width:440px;background:#fff;border-radius:14px;box-shadow:0 2px 14px rgba(2,38,103,.09);padding:28px;text-align:center}h1{font-size:20px;margin:0 0 10px}p{line-height:1.55;color:#52606d;margin:0 0 10px}' +
        'button,a.b{display:inline-block;margin-top:8px;background:#0a45a9;color:#fff;border:0;border-radius:9px;padding:11px 20px;font-weight:600;font-size:15px;text-decoration:none;cursor:pointer}</style></head>' +
        `<body><main><h1>${esc(title)}</h1>${body}<p style="margin-top:18px;font-size:12px;color:#9aa5b1">${esc(site)}</p></main></body></html>`
    );
};

const redirect = (res, url) => res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').redirect(302, url);

/** Master class seats can be opened from 60 minutes before the start until the class has ended. */
const MC_OPENS_MINUTES = 60;

const joinMasterClass = async (res, registrationId) => {
  const reg = await MasterClassRegistration.findByPk(registrationId);
  const mc = reg && (await MasterClass.findByPk(reg.master_class_id));
  if (!reg || !mc) return page(res, 404, 'Link not found', '<p>This join link is not valid.</p>');
  if (reg.status !== 'registered') return page(res, 403, 'Seat not active', '<p>This seat was cancelled or refunded. If you think this is a mistake, please contact us.</p>');
  if (mc.status === 'cancelled') return page(res, 410, 'Class cancelled', `<p>"${esc(mc.title)}" has been cancelled.</p>`);

  const start = new Date(mc.start_at).getTime();
  const end = mc.end_at ? new Date(mc.end_at).getTime() : start + 2 * 3600 * 1000;
  const now = Date.now();
  if (now < start - MC_OPENS_MINUTES * 60 * 1000) {
    return page(res, 200, mc.title, `<p>The class starts on <strong>${esc(formatWhen(mc.start_at, mc.timezone))}</strong>.</p><p>Open this link again shortly before it starts (from ${MC_OPENS_MINUTES} minutes before). We will also remind you.</p>`);
  }
  if (now > end + 30 * 60 * 1000) return page(res, 410, 'This class has ended', `<p>"${esc(mc.title)}" took place on ${esc(formatWhen(mc.start_at, mc.timezone))}.</p>`);

  try {
    const [first, ...rest] = String(reg.name || '').trim().split(/\s+/);
    const url = await joinUrlFor(roomOfMasterClass(mc), { first_name: first || reg.email, last_name: rest.join(' '), email: reg.email, phone: reg.phone });
    return redirect(res, url);
  } catch (error) {
    console.warn(`[Join] master class ${mc.id} seat ${reg.id}: ${error.message}`);
    return page(res, 503, 'Almost there', '<p>The class link is not ready yet. Please try again in a minute.</p><a class="b" href="">Try again</a>');
  }
};

const joinLiveClass = async (res, classId, userId) => {
  const liveClass = await LiveClass.findByPk(classId);
  const user = await User.findByPk(userId, { attributes: ['id', 'first_name', 'last_name', 'email', 'phone', 'status'] });
  if (!liveClass || !user) return page(res, 404, 'Link not found', '<p>This join link is not valid.</p>');
  const enrollment = await getAccessEnrollment(user.id, liveClass.course_id);
  if (!enrollment || user.status !== 'active') return page(res, 403, 'No access', '<p>Your enrollment for this course is not active. Please log in to your account or contact us.</p>');
  if (liveClass.status === 'cancelled') return page(res, 410, 'Class cancelled', `<p>"${esc(liveClass.title)}" has been cancelled.</p>`);
  if (liveClass.status === 'completed') return page(res, 410, 'This class has ended', `<p>"${esc(liveClass.title)}" has already ended. The recording will appear in your course.</p>`);

  const win = await joinWindow(liveClass);
  if (!win.can_join) {
    return page(res, 200, liveClass.title, `<p>The class starts on <strong>${esc(formatWhen(liveClass.scheduled_start, liveClass.timezone))}</strong>.</p><p>You can join from ${esc(formatWhen(win.join_opens_at, liveClass.timezone))}. Open this link again then.</p>`);
  }
  try {
    const url = await joinUrlFor(roomOfLiveClass(liveClass), user);
    await recordLiveClassJoin(liveClass, user.id, enrollment);
    return redirect(res, url);
  } catch (error) {
    console.warn(`[Join] live class ${liveClass.id} user ${user.id}: ${error.message}`);
    return page(res, 503, 'Almost there', '<p>The class link is not ready yet. Please try again in a minute.</p><a class="b" href="">Try again</a>');
  }
};

/** GET /join/:token */
export const openJoinLink = async (req, res) => {
  const parsed = parseJoinToken(req.params.token);
  if (!parsed) return page(res, 404, 'Link not found', '<p>This join link is not valid. Please use the latest link we sent you.</p>');
  return parsed.kind === 'master_class' ? joinMasterClass(res, parsed.registrationId) : joinLiveClass(res, parsed.classId, parsed.userId);
};

/** GET /unsubscribe/:token - asks for confirmation (mail scanners open links; only the POST unsubscribes). */
export const unsubscribePage = async (req, res) => {
  const email = parseUnsubscribeToken(req.params.token);
  if (!email) return page(res, 404, 'Link not found', '<p>This unsubscribe link is not valid.</p>');
  return page(
    res,
    200,
    'Unsubscribe',
    `<p>Stop announcement emails to <strong>${esc(email)}</strong>?</p><p style="font-size:13px">You will still get emails about classes you booked and about your account.</p><form method="post"><button type="submit">Unsubscribe</button></form>`
  );
};

/** POST /unsubscribe/:token (also used by one-click List-Unsubscribe). */
export const unsubscribe = async (req, res) => {
  const email = parseUnsubscribeToken(req.params.token);
  if (!email) return page(res, 404, 'Link not found', '<p>This unsubscribe link is not valid.</p>');
  await optOutEmail(email);
  return page(res, 200, 'Unsubscribed', `<p>${esc(email)} will not get announcement emails any more.</p>`);
};

export default { openJoinLink, unsubscribePage, unsubscribe };
