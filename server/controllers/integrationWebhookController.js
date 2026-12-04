import crypto from 'crypto';
import { LiveClass } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { getSetting } from '../services/settingsService.js';
import { verifyWebhook, parseWebhook, recordingFromWebhook } from '../services/webinarGgService.js';
import { applyWhatsAppStatus, applyWhatsAppReply } from '../services/messagingService.js';
import { notifyUsers, getCourseStudentIds } from '../services/notificationService.js';
import { startRecordingUploadsNow } from '../services/liveClassRecordingService.js';

/** Raw request body (mounted with express.raw in index.js). */
const rawOf = (req) => (Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {})));
const jsonOf = (raw) => {
  try {
    return JSON.parse(raw.toString('utf8') || '{}');
  } catch {
    throw ApiError.badRequest('Body is not valid JSON.');
  }
};

/**
 * POST /webhooks/webinar-gg?key=<secret>
 * Address shown by Admin > Settings > Meetings > Test connection; paste it in webinar.gg's webhook settings.
 *   webinar.started            -> the live class is marked Live
 *   webinar.recording.created  -> the MP4 is copied to Vimeo into the course (services/liveClassRecordingService.js)
 * Unknown webinars are acknowledged and ignored.
 */
export const webinarGgWebhook = async (req, res) => {
  const raw = rawOf(req);
  if (!(await verifyWebhook({ key: req.query.key, rawBody: raw, headers: req.headers }))) throw ApiError.unauthorized('Invalid webhook key or signature.');
  const { event, webinarId, data } = parseWebhook(jsonOf(raw));
  if (!webinarId) return res.status(200).json({ success: true, ignored: 'no webinar id' });

  const classes = await LiveClass.findAll({ where: { meeting_provider: 'webinar_gg', zoom_meeting_id: webinarId } });
  if (!classes.length) return res.status(200).json({ success: true, ignored: 'unknown webinar' });

  const result = [];
  for (const lc of classes) {
    if (event === 'webinar.started' && lc.status === 'scheduled') {
      await lc.update({ status: 'live' });
      await notifyUsers(await getCourseStudentIds(lc.course_id), {
        title: 'Live class has started',
        message: `"${lc.title}" is live now. Join from your Live Classes page.`,
        type: 'live_class_started',
        reference_type: 'live_class',
        reference_id: lc.id
      });
      result.push({ live_class: lc.id, action: 'marked_live' });
    } else if (event === 'webinar.recording.created') {
      const rec = recordingFromWebhook(data);
      if (!rec.ready) {
        result.push({ live_class: lc.id, action: 'recording_not_ready', status: rec.status || null });
      } else if (['uploading', 'uploaded'].includes(lc.recording_status) && lc.external_recording_url === rec.url) {
        result.push({ live_class: lc.id, action: 'already_handled' });
      } else if (lc.recording_status === 'uploading' || lc.recording_status === 'uploaded') {
        result.push({ live_class: lc.id, action: 'ignored_second_recording' });
      } else {
        await lc.update({ external_recording_url: rec.url.slice(0, 1000), recording_status: 'pending', recording_attempts: 0, recording_error: null, recording_checked_at: null });
        result.push({ live_class: lc.id, action: 'recording_queued' });
      }
    }
  }
  // Copy to Vimeo right away (not at the next 5-minute run).
  if (result.some((r) => r.action === 'recording_queued')) startRecordingUploadsNow();
  console.log(`[webinar.gg] ${event || 'event'} webinar=${webinarId}: ${JSON.stringify(result)}`);
  return res.status(200).json({ success: true, result });
};

/**
 * GET /webhooks/whatsapp - Meta's subscription check (hub.verify_token = setting whatsapp_webhook_verify_token).
 */
export const whatsappVerify = async (req, res) => {
  const expected = await getSetting('whatsapp_webhook_verify_token');
  if (req.query['hub.mode'] === 'subscribe' && expected && req.query['hub.verify_token'] === expected) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  return res.status(403).type('text/plain').send('Forbidden');
};

/**
 * POST /webhooks/whatsapp - delivery reports (sent / delivered / read / failed) and incoming replies
 * (STOP / START). Signed by Meta with the app secret (X-Hub-Signature-256).
 */
export const whatsappWebhook = async (req, res) => {
  const raw = rawOf(req);
  const secret = await getSetting('whatsapp_app_secret');
  if (!secret) throw new ApiError(403, 'Set the WhatsApp app secret in Admin > Settings > WhatsApp to accept delivery reports.');
  const given = String(req.headers['x-hub-signature-256'] || '').replace(/^sha256=/, '');
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw ApiError.unauthorized('Invalid signature.');

  const body = jsonOf(raw);
  let statuses = 0;
  let replies = 0;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const st of value.statuses || []) if (await applyWhatsAppStatus(st)) statuses += 1;
      for (const msg of value.messages || []) {
        const text = msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || '';
        if (await applyWhatsAppReply({ from: msg.from, text })) replies += 1;
      }
    }
  }
  return res.status(200).json({ success: true, statuses, replies });
};

export default { webinarGgWebhook, whatsappVerify, whatsappWebhook };
