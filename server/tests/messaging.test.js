/**
 * Meeting platforms (webinar.gg / Zoom / own link) and email + WhatsApp messaging.
 *
 *   DB_NAME=lms_db_test npm test
 *
 * Refuses to run unless DB_NAME ends with "_test" (the database is recreated). webinar.gg, the WhatsApp Cloud API
 * and the SMTP server are small fake servers started by this file: nothing leaves this computer.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

process.env.NODE_ENV = 'test';
process.env.DISABLE_SCHEDULER = 'true';
process.env.AUTH_RATE_LIMIT = '1000';
process.env.STORAGE_DRIVER = 'local';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atv-test-uploads-'));
// Real credentials from the developer .env must never be used by tests.
for (const key of [
  'WOOCOMMERCE_ENABLED', 'WOOCOMMERCE_URL', 'WOOCOMMERCE_CONSUMER_KEY', 'WOOCOMMERCE_CONSUMER_SECRET', 'WOOCOMMERCE_WEBHOOK_SECRET', 'ATV_SITE_WEBHOOK_SECRET',
  'MAIL_HOST', 'MAIL_USER', 'MAIL_PASSWORD', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET',
  'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_BUSINESS_ACCOUNT_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'WEBINAR_GG_API_TOKEN', 'WEBINAR_GG_API_URL', 'WEBINAR_GG_WEBHOOK_KEY', 'WEBINAR_GG_WEBHOOK_SECRET', 'API_URL',
  'VIMEO_ACCESS_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_R2_ACCESS_KEY_ID', 'CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'CLOUDFLARE_R2_BUCKET'
]) process.env[key] = '';

if (!/_test$/.test(process.env.DB_NAME || '')) throw new Error('Refusing to run: set DB_NAME to a database ending in "_test" (it will be wiped).');

const ADMIN = { email: 'admin@test.local', password: 'Admin12345' };
const APP_SECRET = 'test-app-secret';
let request;
let app;
let models;
let messaging;
const fakes = { webinar: [], whatsapp: [], mail: [] };
const servers = [];
const state = {};
const auth = (token) => ({ Authorization: `Bearer ${token}` });

/* ------------------------------------------------------------------ fake services */

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const readBody = (req) => new Promise((resolve) => {
  let data = '';
  req.on('data', (c) => (data += c));
  req.on('end', () => resolve(data ? JSON.parse(data) : {}));
});

/** webinar.gg: create, list, join-token; editing / deleting is "not supported" (404) like the undocumented API. */
const fakeWebinarGg = async () => {
  let n = 0;
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    fakes.webinar.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
    const send = (status, json) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
    if (req.headers.authorization !== 'Bearer wg-token') return send(401, { message: 'Unauthorized' });
    if (req.method === 'POST' && req.url === '/api/v1/webinar/') {
      // like the real API: wall-clock date + time + meridiem, an ISO date is refused
      if (!body.title || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') || !/^\d{2}:\d{2}$/.test(body.time || '') || !['AM', 'PM'].includes(body.meridiem)) {
        return send(400, { success: false, data: null, error: 'title, date, time, meridiem are required' });
      }
      n += 1;
      return send(201, { data: { id: `wg-${n}`, title: body.title, url: `https://webinar.gg/webinar-page/wg-${n}` } });
    }
    if (req.method === 'GET' && req.url.startsWith('/api/v1/webinar/?')) return send(200, { data: [] });
    if (req.method === 'POST' && req.url === '/api/v1/webinar/join-token') return send(200, { token: `tok-${body.firstName}`, expiresAt: new Date(Date.now() + 600000).toISOString(), expiresInSeconds: 600 });
    return send(404, { message: 'Not found' });
  });
  servers.push(server);
  return listen(server);
};

/** WhatsApp Cloud API: accepts every message and returns a wamid. */
const fakeWhatsApp = async () => {
  let n = 0;
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    n += 1;
    fakes.whatsapp.push({ url: req.url, body });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ messages: [{ id: `wamid.${n}` }] }));
  });
  servers.push(server);
  return listen(server);
};

/** Minimal SMTP server that keeps every message. */
const fakeSmtp = async () => {
  const server = net.createServer((socket) => {
    let data = null;
    let mail = { to: [] };
    socket.write('220 fake ESMTP\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let i;
      while ((i = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line === '.') {
            fakes.mail.push({ ...mail, raw: data });
            data = null;
            mail = { to: [] };
            socket.write('250 queued\r\n');
          } else data += `${line}\n`;
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250-fake\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd === 'AUTH') socket.write('235 ok\r\n');
        else if (cmd === 'MAIL') socket.write('250 ok\r\n');
        else if (cmd === 'RCPT') {
          mail.to.push(line.replace(/.*<(.*)>.*/, '$1'));
          socket.write('250 ok\r\n');
        } else if (cmd === 'DATA') {
          data = '';
          socket.write('354 go\r\n');
        } else if (cmd === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  servers.push(server);
  return listen(server);
};

/** Decoded text of a fake mail (quoted-printable soft breaks removed). */
const mailText = (m) => m.raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=');

before(async () => {
  const env = { ...process.env, SEED_ADMIN_EMAIL: ADMIN.email, SEED_ADMIN_PASSWORD: ADMIN.password };
  execFileSync(process.execPath, ['scripts/migrate.js', '--fresh'], { cwd: ROOT, env, stdio: 'ignore' });
  execFileSync(process.execPath, ['scripts/seed.js'], { cwd: ROOT, env, stdio: 'ignore' });

  const [wgPort, waPort, smtpPort] = await Promise.all([fakeWebinarGg(), fakeWhatsApp(), fakeSmtp()]);
  process.env.WHATSAPP_API_BASE = `http://127.0.0.1:${waPort}`;

  ({ default: request } = await import('supertest'));
  ({ default: app } = await import('../index.js'));
  models = await import('../models/index.js');
  messaging = await import('../services/messagingService.js');
  const { updateSettings } = await import('../services/settingsService.js');
  await updateSettings(
    {
      api_url: 'https://api.example.test',
      frontend_url: 'https://academy.example.test',
      mail_host: '127.0.0.1',
      mail_port: String(smtpPort),
      mail_secure: 'false',
      mail_user: 'fake',
      mail_password: 'fake',
      mail_from_address: 'academy@example.test',
      whatsapp_enabled: 'true',
      whatsapp_phone_number_id: 'PNID',
      whatsapp_access_token: 'wa-token',
      whatsapp_app_secret: APP_SECRET,
      whatsapp_webhook_verify_token: 'verify-me',
      zoom_enabled: 'false',
      meeting_default_provider: 'webinar_gg',
      webinar_gg_enabled: 'true',
      webinar_gg_api_token: 'wg-token',
      webinar_gg_api_url: `http://127.0.0.1:${wgPort}/api/v1`,
      messaging_rate_per_minute: '6000'
    },
    null
  );

  const res = await request(app).post('/api/v1/auth/login').send(ADMIN);
  assert.equal(res.status, 200, res.body.message);
  state.admin = res.body.data.token;
});

after(async () => {
  for (const s of servers) s.close();
  await models.sequelize.close();
});

const queue = async () => {
  let n = 0;
  for (let i = 0; i < 10; i += 1) {
    const handled = await messaging.processQueue({ limit: 100 });
    n += handled;
    if (!handled) break;
  }
  return n;
};

/* ------------------------------------------------------------------ pure helpers */

test('master class confirmation: the join link comes with the reminders, or now if no reminder will carry it', async () => {
  const { automaticText } = await import('../services/messagingService.js');
  const base = { first_name: 'Riya', title: 'Thumbnails', when: 'Sat, 12 Dec, 6:00 pm IST', link: 'https://academy.example.test/join/m1-x', minutes: 15 };
  const both = automaticText('mc_confirmed', { ...base, remind_day_before: true, remind_before_start: true });
  assert.match(both.text, /You will get your joining link 1 day before and again 15 minutes before the class starts\./);
  assert.ok(!both.text.includes('/join/') && !both.buttonUrl, 'no link, no button');
  assert.equal(both.params[3], 'sent 1 day before and 15 minutes before the class');
  const late = automaticText('mc_confirmed', { ...base, remind_day_before: false, remind_before_start: true });
  assert.match(late.text, /You will get your joining link 15 minutes before the class starts\./, 'booked less than a day before');
  const none = automaticText('mc_confirmed', { ...base, remind_day_before: false, remind_before_start: false });
  assert.match(none.text, /Your personal join link: https:\/\/academy\.example\.test\/join\/m1-x/, 'reminders off: the link is sent now');
  assert.equal(none.buttonUrl, base.link);
});

test('join links are signed: a changed id or signature is rejected', async () => {
  const links = await import('../services/joinLinkService.js');
  const token = links.masterClassToken(42);
  assert.deepEqual(links.parseJoinToken(token), { kind: 'master_class', registrationId: 42 });
  assert.deepEqual(links.parseJoinToken(links.liveClassToken(7, 9)), { kind: 'live_class', classId: 7, userId: 9 });
  assert.equal(links.parseJoinToken(token.replace('m42', 'm43')), null, 'another seat id with the same signature');
  assert.equal(links.parseJoinToken(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`), null, 'changed signature');
  assert.equal(links.parseJoinToken('m42'), null);
  assert.equal(links.parseUnsubscribeToken(links.unsubscribeToken('Riya@Example.com')), 'riya@example.com');
});

test('webinar.gg webhook payloads: recording link and readiness', async () => {
  const wg = await import('../services/webinarGgService.js');
  assert.deepEqual(wg.parseWebhook({ event: 'webinar.started', data: { webinarId: 'abc' } }).webinarId, 'abc');
  assert.equal(wg.recordingFromWebhook({ webinarId: 'a', recordingId: 'r', status: 'completed', mp4Url: 'https://cdn.example/r.mp4' }).ready, true);
  assert.equal(wg.recordingFromWebhook({ status: 'processing', mp4Url: 'https://cdn.example/r.mp4' }).ready, false, 'still processing');
  assert.equal(wg.recordingFromWebhook({ status: 'completed', m3u8Url: 'https://cdn.example/r.m3u8', mainUrl: 'https://cdn.example/r.m3u8' }).ready, false, 'HLS only is not used');
  assert.equal(wg.recordingFromWebhook({ status: 'ready', mp4Url: 'http://insecure/r.mp4' }).ready, false, 'https only');
  assert.equal(messaging.fillPlaceholders('Hi {first_name} / {{name}} {unknown}', { first_name: 'Riya', name: 'Riya Sen' }), 'Hi Riya / Riya Sen {unknown}');
});

/* ------------------------------------------------------------------ master class on webinar.gg */

test('master class on webinar.gg: room created, confirmation by email + WhatsApp with a personal join link', async () => {
  const start = new Date(Date.now() + 3 * 3600 * 1000);
  const res = await request(app)
    .post('/api/v1/admin/master-classes')
    .set(auth(state.admin))
    .field('title', 'Thumbnail Masterclass')
    .field('start_at', start.toISOString())
    .field('end_at', new Date(start.getTime() + 90 * 60000).toISOString())
    .field('price', '499')
    .field('status', 'published')
    .field('meeting_provider', 'webinar_gg')
    .field('remind_minutes', '15');
  assert.equal(res.status, 201, res.body.message);
  const mc = res.body.data.master_class;
  assert.equal(mc.meeting_provider, 'webinar_gg');
  assert.equal(mc.meeting_id, 'wg-1');
  assert.equal(mc.join_url, 'https://webinar.gg/webinar-page/wg-1');
  const created = fakes.webinar.find((r) => r.method === 'POST' && r.url === '/api/v1/webinar/');
  assert.equal(created.body.title, 'Thumbnail Masterclass');
  assert.equal(created.body.duration, 90, 'duration in minutes');
  const expected = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(start).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
  assert.equal(created.body.date, `${expected.year}-${expected.month}-${expected.day}`, 'date in India time');
  assert.equal(created.body.time, `${expected.hour}:${expected.minute}`);
  assert.equal(created.body.meridiem, expected.dayPeriod.toUpperCase());
  assert.equal(created.body.timezone, 'Asia/Kolkata');
  assert.equal(created.body.recordingEnabled, true, 'cloud recording switched on');
  state.mcId = mc.id;

  // A paid store order registers the buyer and queues the confirmation (email + WhatsApp).
  const { syncMasterClassLines } = await import('../services/masterClassService.js');
  await models.MasterClass.update({ woocommerce_product_id: 9001 }, { where: { id: mc.id } });
  const order = { id: 5001, number: '5001', email: 'riya@example.test', phone: '98765 00000', firstName: 'Riya', lastName: 'Sen', status: 'processing', lineItems: [{ id: 1, productId: 9001, variationId: 0, total: 499 }] };
  await syncMasterClassLines(order, true);
  await syncMasterClassLines(order, true); // webhook retry: nothing twice
  const reg = await models.MasterClassRegistration.findOne({ where: { master_class_id: mc.id } });
  state.regId = reg.id;
  assert.ok(reg.confirmation_sent_at);
  assert.equal(await queue(), 2, 'one email + one WhatsApp');

  // GST invoice: emailed once (the webhook retry does not send it again), PDF attached, own series ATV/MC/2627/0001.
  await reg.reload();
  assert.match(reg.invoice_number || '', /^ATV\/MC\/\d{4}\/0001$/, 'seat has a master class invoice number');
  assert.ok(reg.invoice_sent_at, 'invoice sent');
  assert.equal(reg.order_number, '5001');
  const invoices = fakes.mail.filter((m) => m.to.includes('riya@example.test') && /Subject: Your invoice /.test(mailText(m)));
  assert.equal(invoices.length, 1, 'one invoice email');
  assert.match(mailText(invoices[0]), /application\/pdf; name=Invoice-ATV-MC-\d{4}-\d{4}\.pdf/);
  assert.match(mailText(invoices[0]), /Master class<\/td><td>Thumbnail Masterclass/);
  // ...and it is part of the GST exports, like a course invoice
  const gst = await import('../services/gstReportService.js');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const { invoices: exported } = await gst.loadInvoices(gst.parseRange(today, today));
  const row = gst.registerRows(exported, exported[0].data.seller).find((r) => r.invoice_number === reg.invoice_number);
  assert.ok(row, 'master class invoice in the GST register');
  assert.equal(row.total, 499);
  assert.equal(row.order_number, '5001');
  assert.match(row.items, /Master class: Thumbnail Masterclass/);
  assert.equal(row.invoice_for, 'Master class');
  // the Courses / Master classes switch on the GST page
  const range = gst.parseRange(today, today);
  assert.ok((await gst.loadInvoices(range, 'master_class')).invoices.some((i) => i.order.invoice_number === reg.invoice_number));
  assert.ok(!(await gst.loadInvoices(range, 'course')).invoices.some((i) => i.order.invoice_number === reg.invoice_number));
  const mcSummary = await gst.invoiceSummary(range, 'master_class');
  assert.deepEqual(mcSummary.series.map((x) => x.series), [reg.invoice_number.slice(0, -4)]);
  assert.equal(mcSummary.series[0].invoice_for, 'Master class');

  const mail = fakes.mail.find((m) => m.to.includes('riya@example.test') && /Subject: You're in: Thumbnail Masterclass/.test(mailText(m)));
  assert.ok(mail, 'confirmation email sent');
  assert.match(mailText(mail), /Your seat for "Thumbnail Masterclass" is confirmed/);
  assert.match(mailText(mail), /Duration: about 1 h 30 min/, 'class details in the confirmation');
  // this class starts in less than a day, so only the 15-minute reminder is promised
  assert.match(mailText(mail), /You will get your joining link 15 minutes before the class starts/, 'when the link comes');
  assert.match(mailText(mail), /GST invoice is in a separate email/);
  assert.ok(!/\/join\//.test(mailText(mail)), 'no join link in the confirmation: it comes with the reminders');
  assert.ok(!mailText(mail).includes('Your join link'), 'no join button either');
  state.joinToken = (await import('../services/joinLinkService.js')).masterClassToken(reg.id);
  assert.ok(!mailText(mail).includes('webinar.gg/webinar-page'), 'the raw room link is never emailed');
  const wa = fakes.whatsapp.at(-1);
  assert.equal(wa.body.to, '919876500000', 'phone normalised with the country code');
  assert.match(wa.body.text.body, /joining link 15 minutes before/);
  assert.ok(!/\/join\//.test(wa.body.text.body), 'no join link in the WhatsApp confirmation');

  const again = await syncMasterClassLines(order, true);
  assert.equal(again.registrations.length, 1);
  assert.equal(await queue(), 0, 'no second confirmation');
});

test('personal join link: info page before the class, then a fresh webinar.gg token at click time', async () => {
  const early = await request(app).get(`/api/v1/join/${state.joinToken}`);
  assert.equal(early.status, 200);
  assert.match(early.text, /Open this link again shortly before it starts/);

  await models.MasterClass.update({ start_at: new Date(Date.now() + 20 * 60000) }, { where: { id: state.mcId } });
  const go = await request(app).get(`/api/v1/join/${state.joinToken}`);
  assert.equal(go.status, 302);
  assert.equal(go.headers.location, 'https://webinar.gg/webinar-page/wg-1?token=tok-Riya');
  const tokenCall = fakes.webinar.filter((r) => r.url === '/api/v1/webinar/join-token').at(-1);
  assert.equal(tokenCall.body.webinarId, 'wg-1');
  assert.equal(tokenCall.body.email, 'riya@example.test');
  assert.equal(tokenCall.body.lastName, 'Sen');

  const forged = await request(app).get(`/api/v1/join/m${state.regId + 1}-${state.joinToken.split('-')[1]}`);
  assert.equal(forged.status, 404);

  await models.MasterClassRegistration.update({ status: 'refunded' }, { where: { id: state.regId } });
  const refunded = await request(app).get(`/api/v1/join/${state.joinToken}`);
  assert.equal(refunded.status, 403);
  await models.MasterClassRegistration.update({ status: 'registered' }, { where: { id: state.regId } });
});

test('reminders: 1 day before and N minutes before, each once; late buyers skip the day-before one', async () => {
  const start = new Date(Date.now() + 23 * 3600 * 1000);
  start.setMilliseconds(0);
  await models.MasterClass.update({ start_at: start, end_at: new Date(start.getTime() + 3600000) }, { where: { id: state.mcId } });
  await models.sequelize.query('UPDATE master_class_registrations SET created_at = ? WHERE id = ?', { replacements: [new Date(Date.now() - 3 * 86400000), state.regId] });
  // A second buyer who booked after the 24-hour mark.
  const late = await models.MasterClassRegistration.create({ master_class_id: state.mcId, email: 'late@test.local', name: 'Late Buyer', phone: '9000000001', amount_paid: 499, status: 'registered' });

  assert.equal(await messaging.planReminders(new Date()), 2, 'day-before: email + WhatsApp for the early buyer only');
  assert.equal(await messaging.planReminders(new Date()), 0, 'running again queues nothing');
  await queue();
  const dayBefore = fakes.mail.filter((m) => /Subject: Tomorrow: Thumbnail Masterclass/.test(mailText(m)));
  assert.deepEqual(dayBefore.map((m) => m.to[0]), ['riya@example.test']);

  // The class now starts in 14 minutes (queued messages go out once their real due time has passed).
  const soonStart = new Date(Date.now() + 14 * 60000);
  soonStart.setMilliseconds(0);
  await models.MasterClass.update({ start_at: soonStart, end_at: new Date(soonStart.getTime() + 3600000) }, { where: { id: state.mcId } });
  assert.equal(await messaging.planReminders(new Date()), 4, 'starting soon: both buyers, email + WhatsApp');
  assert.equal(await messaging.planReminders(new Date(Date.now() + 60000)), 0);
  await queue();
  const starting = fakes.mail.filter((m) => /Subject: Starting in 15 minutes/.test(mailText(m)));
  assert.equal(starting.length, 2);
  assert.ok(starting.every((m) => /\/join\/m\d+-/.test(mailText(m))), 'join link in the starting-soon message');
  state.lateId = late.id;
});

test('rescheduling and cancelling a master class message every buyer; webinar.gg edits that fail become a warning', async () => {
  const newStart = new Date(Date.now() + 5 * 86400000);
  const res = await request(app)
    .put(`/api/v1/admin/master-classes/${state.mcId}`)
    .set(auth(state.admin))
    .field('start_at', newStart.toISOString())
    .field('end_at', new Date(newStart.getTime() + 3600000).toISOString());
  assert.equal(res.status, 200, res.body.message);
  assert.match(res.body.data.warning || '', /webinar\.gg could not be updated automatically/);
  assert.ok(fakes.webinar.some((r) => r.method === 'PUT' && r.url === '/api/v1/webinar/wg-1'));
  await queue();
  assert.equal(fakes.mail.filter((m) => /Subject: New time: Thumbnail Masterclass/.test(mailText(m))).length, 2);

  const msgs = await request(app).get(`/api/v1/admin/master-classes/${state.mcId}/messages`).set(auth(state.admin));
  assert.equal(msgs.status, 200);
  const riya = msgs.body.data.seats.find((s) => s.email === 'riya@example.test');
  assert.ok(riya.messages.some((m) => m.event === 'mc_day_before' && m.channel === 'whatsapp' && m.status === 'sent'));

  const resend = await request(app).post(`/api/v1/admin/master-classes/${state.mcId}/messages`).set(auth(state.admin)).send({ event: 'mc_starting', registration_id: state.lateId });
  assert.equal(resend.status, 200, resend.body.message);
  assert.equal(await queue(), 2, 'manual resend to one seat goes out even though it was sent before');

  const cancel = await request(app).put(`/api/v1/admin/master-classes/${state.mcId}`).set(auth(state.admin)).field('status', 'cancelled');
  assert.equal(cancel.status, 200, cancel.body.message);
  assert.ok(fakes.webinar.some((r) => r.method === 'DELETE' && r.url === '/api/v1/webinar/wg-1'));
  await queue();
  assert.equal(fakes.mail.filter((m) => /Subject: Cancelled: Thumbnail Masterclass/.test(mailText(m))).length, 2);
  const closed = await request(app).get(`/api/v1/join/${state.joinToken}`);
  assert.equal(closed.status, 410);
});

/* ------------------------------------------------------------------ admin messages */

test('admin messages: selected people, placeholders, schedule, cancel, validation', async () => {
  const bad = await request(app).post('/api/v1/admin/messages').set(auth(state.admin)).send({ audience_type: 'master_class', audience_id: state.mcId, channels: ['email'], message: 'x' });
  assert.equal(bad.status, 400, 'email without a subject');

  const people = await request(app).get(`/api/v1/admin/messages/audience?audience_type=master_class&audience_id=${state.mcId}`).set(auth(state.admin));
  assert.equal(people.status, 200);
  assert.equal(people.body.data.contacts.length, 2);
  const riya = people.body.data.contacts.find((c) => c.email === 'riya@example.test');

  const before = fakes.mail.length;
  const send = await request(app)
    .post('/api/v1/admin/messages')
    .set(auth(state.admin))
    .send({ audience_type: 'master_class', audience_id: state.mcId, selection: 'selected', recipient_keys: [riya.key], channels: ['email', 'whatsapp'], subject: 'Hello {first_name}', message: 'Your link: {join_link}' });
  assert.equal(send.status, 201, send.body.message);
  await queue();
  const sent = fakes.mail.slice(before);
  assert.equal(sent.length, 1, 'only the selected person');
  assert.match(mailText(sent[0]), /Subject: Hello Riya/);
  assert.match(mailText(sent[0]), /\/join\/m\d+-/);
  assert.match(mailText(sent[0]), /\/api\/v1\/unsubscribe\//, 'admin emails carry an unsubscribe link');
  const campaign = (await request(app).get(`/api/v1/admin/messages/${send.body.data.campaign.id}`).set(auth(state.admin))).body.data;
  assert.equal(campaign.campaign.status, 'sent');
  assert.equal(campaign.deliveries.length, 2);

  const later = await request(app)
    .post('/api/v1/admin/messages')
    .set(auth(state.admin))
    .send({ audience_type: 'master_class', audience_id: state.mcId, channels: ['email'], subject: 'Later', message: 'Later', scheduled_at: new Date(Date.now() + 86400000).toISOString() });
  assert.equal(later.status, 201);
  assert.equal(later.body.data.campaign.status, 'scheduled');
  assert.equal(await queue(), 0, 'not sent before its time');
  const stop = await request(app).post(`/api/v1/admin/messages/${later.body.data.campaign.id}/cancel`).set(auth(state.admin));
  assert.equal(stop.body.data.campaign.status, 'cancelled');
});

test('WhatsApp webhook: verify, delivery reports, STOP / START; unsubscribe link for admin emails', async () => {
  const verify = await request(app).get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=123');
  assert.equal(verify.text, '123');
  assert.equal((await request(app).get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1')).status, 403);

  const delivery = await models.MessageDelivery.findOne({ where: { channel: 'whatsapp', status: 'sent' }, order: [['id', 'ASC']] });
  const sign = (body) => `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
  const statusBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: delivery.provider_message_id, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }] });
  const unsigned = await request(app).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=00').send(statusBody);
  assert.equal(unsigned.status, 401);
  const ok = await request(app).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(statusBody)).send(statusBody);
  assert.equal(ok.body.statuses, 1);
  assert.equal((await delivery.reload()).status, 'read');

  const stopBody = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '919876500000', type: 'text', text: { body: 'STOP' } }] } }] }] });
  await request(app).post('/api/v1/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(stopBody)).send(stopBody);
  assert.ok(await models.MessageOptOut.findOne({ where: { channel: 'whatsapp', address: '919876500000' } }));
  const res = await request(app)
    .post('/api/v1/admin/messages')
    .set(auth(state.admin))
    .send({ audience_type: 'master_class', audience_id: state.mcId, channels: ['whatsapp'], message: 'Hi {first_name}' });
  const rows = await models.MessageDelivery.findAll({ where: { campaign_id: res.body.data.campaign.id } });
  assert.equal(rows.find((r) => r.to_address === '919876500000').status, 'skipped');
  assert.equal(rows.find((r) => r.to_address === '919876500000').error, 'Unsubscribed');

  const links = await import('../services/joinLinkService.js');
  const token = links.unsubscribeToken('riya@example.test');
  const pageRes = await request(app).get(`/api/v1/unsubscribe/${token}`);
  assert.match(pageRes.text, /Stop announcement emails/);
  assert.ok(!(await models.MessageOptOut.findOne({ where: { channel: 'email' } })), 'opening the page does not unsubscribe (mail scanners)');
  await request(app).post(`/api/v1/unsubscribe/${token}`);
  assert.ok(await models.MessageOptOut.findOne({ where: { channel: 'email', address: 'riya@example.test' } }));
});

/* ------------------------------------------------------------------ course live class on webinar.gg */

test('live class on webinar.gg: created from the admin form, students join with a personal link, recording arrives by webhook', async () => {
  const { User, Role, Category, Course, CourseTutor, CourseSection, Enrollment, LiveClass } = models;
  const tutorRole = await Role.findOne({ where: { name: 'tutor' } });
  const studentRole = await Role.findOne({ where: { name: 'student' } });
  const tutor = await User.create({ role_id: tutorRole.id, first_name: 'Tara', email: 'tutor@test.local', password_hash: 'x', status: 'active' });
  const category = await Category.create({ name: 'Design', slug: 'design' });
  const course = await Course.create({ category_id: category.id, created_by: tutor.id, title: 'Photoshop', slug: 'photoshop', status: 'published' });
  await CourseTutor.create({ course_id: course.id, tutor_id: tutor.id });
  const section = await CourseSection.create({ course_id: course.id, title: 'Week 1', sort_order: 1 });
  const reg = await request(app).post('/api/v1/auth/register').send({ first_name: 'Sam', last_name: 'Student', email: 'sam@test.local', password: 'Student123', phone: '9876543210' });
  assert.equal(reg.status, 201, reg.body.message);
  const sam = await User.findOne({ where: { email: 'sam@test.local' } });
  assert.equal(sam.role_id, studentRole.id);
  await Enrollment.create({ user_id: sam.id, course_id: course.id, status: 'active' });

  const start = new Date(Date.now() + 10 * 60000);
  const created = await request(app)
    .post('/api/v1/admin/live-classes')
    .set(auth(state.admin))
    .send({ course_id: course.id, section_id: section.id, title: 'Layers deep dive', scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 3600000).toISOString(), tutor_ids: [tutor.id], meeting_provider: 'webinar_gg', notify_students: false });
  assert.equal(created.status, 201, created.body.message);
  const lc = created.body.data.live_class;
  assert.equal(lc.meeting_provider, 'webinar_gg');
  assert.equal(lc.meeting_type, 'webinar');
  assert.match(lc.zoom_meeting_id, /^wg-\d+$/);
  assert.equal(lc.recording_status, 'pending');

  const join = await request(app).post(`/api/v1/student/live-classes/${lc.id}/join`).set(auth(reg.body.data.token));
  assert.equal(join.status, 200, join.body.message);
  assert.equal(join.body.data.join_url, `https://webinar.gg/webinar-page/${lc.zoom_meeting_id}?token=tok-Sam`);
  assert.equal(join.body.data.provider, 'webinar_gg');

  // The 15-minute reminder reaches the student with a personal link to this class.
  assert.equal(await messaging.planReminders(new Date()), 2);
  await queue();
  const mail = fakes.mail.find((m) => m.to.includes('sam@test.local') && /Starting in 15 minutes/.test(mailText(m)));
  assert.ok(mail, 'live class reminder emailed');
  const token = mailText(mail).match(/\/join\/(l\d+u\d+-[A-Za-z0-9_-]{22})/)[1];
  const viaLink = await request(app).get(`/api/v1/join/${token}`);
  assert.equal(viaLink.status, 302);
  assert.match(viaLink.headers.location, /token=tok-Sam$/);

  // webinar.gg webhook: wrong key refused; recording event stores the MP4 link for the Vimeo upload.
  const body = JSON.stringify({ event: 'webinar.recording.created', timestamp: new Date().toISOString(), data: { webinarId: lc.zoom_meeting_id, recordingId: 'rec1', status: 'completed', mp4Url: 'https://cdn.example/rec1.mp4' } });
  const denied = await request(app).post('/api/v1/webhooks/webinar-gg?key=wrong').set('Content-Type', 'application/json').send(body);
  assert.equal(denied.status, 401);
  const { getWebhookKey } = await import('../services/webinarGgService.js');
  const key = await getWebhookKey();
  const started = JSON.stringify({ event: 'webinar.started', data: { webinarId: lc.zoom_meeting_id } });
  await request(app).post(`/api/v1/webhooks/webinar-gg?key=${key}`).set('Content-Type', 'application/json').send(started);
  assert.equal((await LiveClass.findByPk(lc.id)).status, 'live');
  const rec = await request(app).post(`/api/v1/webhooks/webinar-gg?key=${key}`).set('Content-Type', 'application/json').send(body);
  assert.equal(rec.status, 200);
  assert.equal(rec.body.result[0].action, 'recording_queued');
  const after = await LiveClass.findByPk(lc.id);
  assert.equal(after.external_recording_url, 'https://cdn.example/rec1.mp4');
  assert.equal(after.recording_status, 'pending');

  const settings = await request(app).post('/api/v1/admin/settings/meetings/test').set(auth(state.admin));
  assert.equal(settings.status, 200, settings.body.message);
  assert.equal(settings.body.data.webhook_url, `https://api.example.test/api/v1/webhooks/webinar-gg?key=${key}`);

  const list = await request(app).get('/api/v1/admin/live-classes').set(auth(state.admin));
  assert.equal(list.body.data.platforms.webinar_gg, true);
  assert.equal(list.body.data.platforms.default_provider, 'webinar_gg');
});

/* ------------------------------------------------------------------ class held for an existing curriculum lesson */

test('a live class can be scheduled for an existing lesson: no extra lesson, students see it there, cancelling keeps the lesson', async () => {
  const { User, Role, Category, Course, CourseTutor, CourseSection, Lecture, Enrollment } = models;
  const tutorRole = await Role.findOne({ where: { name: 'tutor' } });
  const tutor = await User.create({ role_id: tutorRole.id, first_name: 'Lena', email: 'lena@test.local', password_hash: 'x', status: 'active' });
  const category = await Category.create({ name: 'Motion', slug: 'motion' });
  const course = await Course.create({ category_id: category.id, created_by: tutor.id, title: 'After Effects', slug: 'after-effects', status: 'published' });
  await CourseTutor.create({ course_id: course.id, tutor_id: tutor.id });
  const section = await CourseSection.create({ course_id: course.id, title: 'Classes', sort_order: 1 });
  const lesson = await Lecture.create({ section_id: section.id, title: 'Class 5 - Masking', lecture_type: 'video', sort_order: 5, status: 'published' });
  const other = await Course.create({ category_id: category.id, created_by: tutor.id, title: 'Other', slug: 'other-course', status: 'published' });
  const otherSection = await CourseSection.create({ course_id: other.id, title: 'X', sort_order: 1 });
  const foreign = await Lecture.create({ section_id: otherSection.id, title: 'Not this course', lecture_type: 'video', sort_order: 1, status: 'published' });

  const start = new Date(Date.now() + 2 * 86400000);
  const body = (extra) => ({ course_id: course.id, title: 'Class 5 - Masking (live)', scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + 3600000).toISOString(), tutor_ids: [tutor.id], meeting_provider: 'manual', zoom_join_url: 'https://meet.example/abc', notify_students: false, ...extra });

  const wrong = await request(app).post('/api/v1/admin/live-classes').set(auth(state.admin)).send(body({ lecture_id: foreign.id }));
  assert.equal(wrong.status, 400);

  const reg = await request(app).post('/api/v1/auth/register').send({ first_name: 'Ana', last_name: 'Student', email: 'ana@test.local', password: 'Student123', phone: '9876543211' });
  const ana = await User.findOne({ where: { email: 'ana@test.local' } });
  await Enrollment.create({ user_id: ana.id, course_id: course.id, status: 'active' });
  // a student of another course must not get this class's email
  const outsider = await User.create({ role_id: (await Role.findOne({ where: { name: 'student' } })).id, first_name: 'Olu', email: 'olu@test.local', password_hash: 'x', status: 'active' });
  await Enrollment.create({ user_id: outsider.id, course_id: other.id, status: 'active' });
  const mailsBefore = fakes.mail.length;

  const created = await request(app).post('/api/v1/admin/live-classes').set(auth(state.admin)).send(body({ lecture_id: lesson.id, notify_students: true, description: 'Track mattes and roto.' }));
  assert.equal(created.status, 201, created.body.message);
  const lc = created.body.data.live_class;
  assert.equal(Number(lc.lecture_id), lesson.id);
  assert.equal(Number(lc.section_id), section.id);
  assert.equal(await Lecture.count({ where: { section_id: section.id } }), 1, 'no extra lesson was added');

  // Everyone enrolled in the course is emailed the class details right away.
  await queue();
  const sent = fakes.mail.slice(mailsBefore);
  const toAna = sent.find((m) => m.to.includes('ana@test.local') && /New live class/.test(mailText(m)));
  assert.ok(toAna, 'enrolled student emailed');
  assert.match(mailText(toAna), /After Effects/);
  assert.match(mailText(toAna), /Duration: 1 h/);
  assert.match(mailText(toAna), /Tutor: Lena/);
  assert.match(mailText(toAna), /Track mattes and roto/);
  assert.ok(!sent.some((m) => m.to.includes('olu@test.local')), 'students of other courses are not emailed');

  const twice = await request(app).post('/api/v1/admin/live-classes').set(auth(state.admin)).send(body({ lecture_id: lesson.id }));
  assert.equal(twice.status, 409, 'one upcoming class per lesson');

  const studentAuth = auth(reg.body.data.token);
  const curriculum = await request(app).get(`/api/v1/student/courses/${course.id}/learn`).set(studentAuth);
  assert.equal(curriculum.status, 200, curriculum.body.message);
  const listed = curriculum.body.data.curriculum[0].lectures.find((l) => l.id === lesson.id);
  assert.equal(listed.liveClass?.id, lc.id, 'the lesson shows the class');
  const page = await request(app).get(`/api/v1/student/lectures/${lesson.id}`).set(studentAuth);
  assert.equal(page.status, 200, page.body.message);
  assert.equal(page.body.data.lecture.live_class?.id, lc.id);

  const cancel = await request(app).patch(`/api/v1/admin/live-classes/${lc.id}/status`).set(auth(state.admin)).send({ status: 'cancelled' });
  assert.equal(cancel.status, 200, cancel.body.message);
  assert.ok(await Lecture.findByPk(lesson.id), 'the curriculum lesson is never deleted');
  const after = await request(app).get(`/api/v1/student/courses/${course.id}/learn`).set(studentAuth);
  assert.equal(after.body.data.curriculum[0].lectures.find((l) => l.id === lesson.id).liveClass, null, 'cancelled class hidden from students');

  const del = await request(app).delete(`/api/v1/admin/live-classes/${lc.id}`).set(auth(state.admin));
  assert.equal(del.status, 200, del.body.message);
  assert.ok(await Lecture.findByPk(lesson.id), 'still there after deleting the class');
});
