/**
 * Coupons made in the LMS are created / updated / withdrawn / deleted in WooCommerce.
 *
 *   DB_NAME=lms_db_test npm test
 *
 * Same safety rules as storePlans.test.js: refuses to run unless DB_NAME ends with "_test" (the database is
 * recreated and seeded first); the WooCommerce REST API is an in-memory fake, nothing leaves this process.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

process.env.NODE_ENV = 'test';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'atv-test-uploads-'));
process.env.DISABLE_SCHEDULER = 'true';
process.env.STORAGE_DRIVER = 'local';
process.env.AUTH_RATE_LIMIT = '1000';
for (const key of [
  'MAIL_HOST', 'MAIL_USER', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID',
  'ZOOM_CLIENT_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'CLOUDFLARE_ACCOUNT_ID', 'VIMEO_ACCESS_TOKEN',
  'WOOCOMMERCE_ENABLED', 'WOOCOMMERCE_URL', 'WOOCOMMERCE_CONSUMER_KEY', 'WOOCOMMERCE_CONSUMER_SECRET', 'WOOCOMMERCE_WEBHOOK_SECRET', 'WOOCOMMERCE_PAID_STATUSES'
]) {
  process.env[key] = '';
}
if (!/_test$/.test(process.env.DB_NAME || '')) {
  throw new Error('Refusing to run: set DB_NAME to a database ending in "_test" (it will be wiped).');
}

const ADMIN = { email: 'admin@test.local', password: 'Admin12345' };
const STORE = 'https://antarikshtv.com';

let request;
let app;
let models;
let axios;
let realRequest;
let syncDueCoupons;
const state = {};
const auth = (token) => ({ Authorization: `Bearer ${token}` });
const day = 86400000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

// ---- in-memory WooCommerce coupons (REST v3 subset) ----
const coupons = new Map();
let nextCouponId = 900;
const calls = [];
const installStore = () => {
  realRequest = axios.request;
  axios.request = async ({ method, url, params = {}, data }) => {
    calls.push({ method, url, params, data });
    const one = url.match(/\/coupons\/(\d+)$/);
    const notFound = () => Object.assign(new Error('Invalid ID.'), { response: { status: 404, data: { code: 'woocommerce_rest_shop_coupon_invalid_id', message: 'Invalid ID.' } } });
    if (method === 'get' && url.endsWith('/coupons')) {
      return { data: [...coupons.values()].filter((c) => !params.code || c.code === String(params.code).toLowerCase()), headers: {} };
    }
    if (method === 'post' && url.endsWith('/coupons')) {
      const code = String(data.code).toLowerCase();
      if ([...coupons.values()].some((c) => c.code === code)) {
        throw Object.assign(new Error('exists'), { response: { status: 400, data: { code: 'woocommerce_rest_coupon_code_already_exists', message: 'The coupon code already exists' } } });
      }
      const coupon = { usage_count: 0, ...data, code, id: nextCouponId++ };
      coupons.set(coupon.id, coupon);
      return { data: coupon, headers: {} };
    }
    if (method === 'put' && one) {
      if (!coupons.has(Number(one[1]))) throw notFound();
      const coupon = { ...coupons.get(Number(one[1])), ...data, code: String(data.code || coupons.get(Number(one[1])).code).toLowerCase() };
      coupons.set(coupon.id, coupon);
      return { data: coupon, headers: {} };
    }
    if (method === 'delete' && one) {
      if (!coupons.has(Number(one[1]))) throw notFound();
      const coupon = coupons.get(Number(one[1]));
      coupons.delete(coupon.id);
      return { data: coupon, headers: {} };
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
};

before(async () => {
  const env = { ...process.env, SEED_ADMIN_EMAIL: ADMIN.email, SEED_ADMIN_PASSWORD: ADMIN.password };
  execFileSync(process.execPath, ['scripts/migrate.js', '--fresh'], { cwd: ROOT, env, stdio: 'ignore' });
  execFileSync(process.execPath, ['scripts/seed.js'], { cwd: ROOT, env, stdio: 'ignore' });
  ({ default: request } = await import('supertest'));
  ({ default: app } = await import('../index.js'));
  models = await import('../models/index.js');
  ({ default: axios } = await import('axios'));
  ({ syncDueCoupons } = await import('../services/couponStoreService.js'));
  installStore();
});

after(async () => {
  axios.request = realRequest;
  await models.sequelize.close();
});

const login = async (email, password) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  assert.equal(res.status, 200, res.body.message);
  return res.body.data.token;
};
const wcCoupon = async (lmsCouponId) => coupons.get(Number((await models.Coupon.findByPk(lmsCouponId)).woocommerce_coupon_id));

test('setup: two courses linked to store products, one without, and the store connection', async () => {
  state.admin = await login(ADMIN.email, ADMIN.password);
  const cats = await request(app).get('/api/v1/public/categories');
  const categoryId = String(cats.body.data.categories[0].id);
  const createCourse = async (title, productId) => {
    const req = request(app).post('/api/v1/admin/courses').set(auth(state.admin)).field('title', title).field('category_id', categoryId).field('price', '4999').field('status', 'published');
    if (productId) req.field('woocommerce_product_id', String(productId));
    const res = await req;
    assert.equal(res.status, 201, res.body.message);
    return res.body.data.course.id;
  };
  state.premiere = await createCourse('Premiere Pro A to Z', 501);
  state.photoshop = await createCourse('Photoshop for Creators', 502);
  state.unlinked = await createCourse('Course not on the store', null);

  // Before the store is connected a coupon is saved in the LMS only.
  const offline = await request(app).post('/api/v1/admin/coupons').set(auth(state.admin)).send({ code: 'OFFLINE10', discount_type: 'percentage', discount_value: 10, expires_at: iso(30 * day) });
  assert.equal(offline.status, 201, offline.body.message);
  assert.equal(offline.body.data.store_sync.skipped, 'store_off');
  assert.equal(calls.length, 0);

  const settings = await request(app)
    .put('/api/v1/admin/settings/woocommerce')
    .set(auth(state.admin))
    .send({ woocommerce_enabled: 'true', woocommerce_url: STORE, woocommerce_webhook_secret: 'secret', woocommerce_consumer_key: 'ck_test', woocommerce_consumer_secret: 'cs_test' });
  assert.equal(settings.status, 200, settings.body.message);
});

test('targets list shows which courses have a store product', async () => {
  const res = await request(app).get('/api/v1/admin/coupons/targets').set(auth(state.admin));
  assert.equal(res.status, 200, res.body.message);
  assert.equal(res.body.data.store_enabled, true);
  const byId = Object.fromEntries(res.body.data.courses.map((c) => [c.id, c.has_product]));
  assert.equal(byId[state.premiere], true);
  assert.equal(byId[state.unlinked], false);
});

test('a coupon for chosen courses is created in WooCommerce with their products', async () => {
  const res = await request(app).post('/api/v1/admin/coupons').set(auth(state.admin)).send({
    code: 'diwali25', description: 'Diwali offer', discount_type: 'percentage', discount_value: 25, expires_at: iso(10 * day),
    course_ids: [state.premiere, state.photoshop], usage_limit: 100, usage_limit_per_user: 1, minimum_order_amount: 1000, individual_use: true
  });
  assert.equal(res.status, 201, res.body.message);
  assert.match(res.body.message, /updated on the store/);
  state.diwali = res.body.data.coupon.id;
  const wc = await wcCoupon(state.diwali);
  assert.equal(wc.code, 'diwali25');
  assert.equal(wc.discount_type, 'percent');
  assert.equal(wc.amount, '25.00');
  assert.deepEqual(wc.product_ids.sort(), [501, 502]);
  assert.equal(wc.usage_limit, 100);
  assert.equal(wc.usage_limit_per_user, 1);
  assert.equal(wc.minimum_amount, '1000.00');
  assert.equal(wc.individual_use, true);
  assert.equal(wc.status, 'publish');
  assert.ok(new Date(`${wc.date_expires_gmt}Z`) > new Date());
});

test('editing, disabling and enabling are pushed to the same WooCommerce coupon', async () => {
  const before = (await models.Coupon.findByPk(state.diwali)).woocommerce_coupon_id;
  const edit = await request(app).put(`/api/v1/admin/coupons/${state.diwali}`).set(auth(state.admin)).send({ discount_type: 'fixed', discount_value: 500, course_ids: [state.premiere] });
  assert.equal(edit.status, 200, edit.body.message);
  let wc = await wcCoupon(state.diwali);
  assert.equal(wc.id, Number(before));
  assert.equal(wc.discount_type, 'fixed_cart');
  assert.equal(wc.amount, '500.00');
  assert.deepEqual(wc.product_ids, [501]);

  const off = await request(app).patch(`/api/v1/admin/coupons/${state.diwali}/status`).set(auth(state.admin)).send({ status: 'inactive' });
  assert.equal(off.status, 200, off.body.message);
  wc = await wcCoupon(state.diwali);
  assert.equal(wc.status, 'draft');
  assert.ok(new Date(`${wc.date_expires_gmt}Z`) < new Date(), 'a disabled coupon cannot be used on the store');

  const on = await request(app).patch(`/api/v1/admin/coupons/${state.diwali}/status`).set(auth(state.admin)).send({ status: 'active' });
  assert.equal(on.status, 200, on.body.message);
  wc = await wcCoupon(state.diwali);
  assert.equal(wc.status, 'publish');
  assert.ok(new Date(`${wc.date_expires_gmt}Z`) > new Date());
});

test('a course without a store product is refused, the LMS coupon keeps the reason', async () => {
  const res = await request(app).post('/api/v1/admin/coupons').set(auth(state.admin)).send({ code: 'NOSTORE', discount_type: 'percentage', discount_value: 5, expires_at: iso(5 * day), course_ids: [state.unlinked] });
  assert.equal(res.status, 201, res.body.message);
  assert.match(res.body.message, /store was not updated: No store product yet for: Course not on the store/);
  assert.equal(res.body.data.coupon.woocommerce_coupon_id, null);
  assert.match(res.body.data.coupon.woocommerce_sync_error, /No store product/);
  assert.ok(![...coupons.values()].some((c) => c.code === 'nostore'));
});

test('a code that already exists in WooCommerce is taken over, not duplicated', async () => {
  coupons.set(777, { id: 777, code: 'summer', amount: '1.00', discount_type: 'percent', usage_count: 3 });
  const res = await request(app).post('/api/v1/admin/coupons').set(auth(state.admin)).send({ code: 'SUMMER', discount_type: 'percentage', discount_value: 15, expires_at: iso(20 * day) });
  assert.equal(res.status, 201, res.body.message);
  assert.equal(Number(res.body.data.coupon.woocommerce_coupon_id), 777);
  assert.equal(res.body.data.coupon.woocommerce_usage_count, 3);
  assert.equal(coupons.get(777).amount, '15.00');
  assert.deepEqual(coupons.get(777).product_ids, [], 'no items chosen = whole store');
  assert.equal([...coupons.values()].filter((c) => c.code === 'summer').length, 1);

  const del = await request(app).delete(`/api/v1/admin/coupons/${res.body.data.coupon.id}`).set(auth(state.admin));
  assert.equal(del.status, 409, 'used on the store: cannot be deleted');
});

test('a coupon starting later stays unusable on the store until the scheduler publishes it', async () => {
  const res = await request(app).post('/api/v1/admin/coupons').set(auth(state.admin)).send({ code: 'NEWYEAR', discount_type: 'percentage', discount_value: 20, start_at: iso(2 * day), expires_at: iso(9 * day) });
  assert.equal(res.status, 201, res.body.message);
  const id = res.body.data.coupon.id;
  assert.equal((await wcCoupon(id)).status, 'draft');

  // time passes: it was pushed (as a draft) before its start, and the start time has now arrived
  await models.Coupon.update({ woocommerce_synced_at: new Date(Date.now() - 120000), start_at: new Date(Date.now() - 60000) }, { where: { id } });
  const run = await syncDueCoupons();
  assert.ok(run.synced >= 1);
  assert.equal((await wcCoupon(id)).status, 'publish');
  assert.equal((await syncDueCoupons()).checked, 0, 'nothing left to do on the next run');
});

test('deleting an unused coupon deletes it in WooCommerce; a coupon deleted there is created again on save', async () => {
  const wcId = Number((await models.Coupon.findByPk(state.diwali)).woocommerce_coupon_id);
  coupons.delete(wcId); // someone deleted it in WooCommerce
  const sync = await request(app).post(`/api/v1/admin/coupons/${state.diwali}/sync`).set(auth(state.admin));
  assert.equal(sync.status, 200, sync.body.message);
  const recreated = Number(sync.body.data.coupon.woocommerce_coupon_id);
  assert.notEqual(recreated, wcId);
  assert.ok(coupons.has(recreated));

  const del = await request(app).delete(`/api/v1/admin/coupons/${state.diwali}`).set(auth(state.admin));
  assert.equal(del.status, 200, del.body.message);
  assert.ok(!coupons.has(recreated));
});
