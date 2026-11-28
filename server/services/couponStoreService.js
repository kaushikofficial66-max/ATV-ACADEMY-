import { Op } from 'sequelize';
import { Coupon, Course, StorePlan, MasterClass } from '../models/index.js';
import {
  isWooCommerceEnabled,
  isApiConfigured,
  findCouponByCode,
  createCoupon as wcCreateCoupon,
  updateCoupon as wcUpdateCoupon,
  deleteCoupon as wcDeleteCoupon
} from './woocommerceService.js';

/**
 * Coupons are made in the LMS (Admin > Coupons) and pushed to WooCommerce, where students use them at checkout.
 * The LMS is the source of truth: every save overwrites the WooCommerce coupon (edits made in WooCommerce are lost).
 *
 *   LMS                                   WooCommerce
 *   percentage / fixed                -> percent / fixed_cart
 *   courses, store plans, master cl.  -> product_ids (their linked store products; none chosen = whole store)
 *   usage_limit, per user, min order  -> usage_limit, usage_limit_per_user, minimum_amount
 *   expires_at                        -> date_expires_gmt
 *   inactive / not started yet        -> draft, and an expiry in the past (so it cannot be used either way)
 *   maximum_discount                  -> not supported by WooCommerce (LMS checkout only)
 * A scheduler job re-pushes coupons whose start time has arrived, and retries failed pushes.
 */

const LOG = '[CouponSync]';

export const idList = (value) => [...new Set((Array.isArray(value) ? value : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/** Store products for the coupon's courses / plans / master classes, and the chosen items that have no product yet. */
export const resolveProducts = async (coupon) => {
  const groups = [
    [Course, idList(coupon.course_ids), 'title', 'course'],
    [StorePlan, idList(coupon.store_plan_ids), 'name', 'store plan'],
    [MasterClass, idList(coupon.master_class_ids), 'title', 'master class']
  ];
  const productIds = [];
  const missing = [];
  for (const [model, ids, label, kind] of groups) {
    if (!ids.length) continue;
    const rows = await model.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', label, 'woocommerce_product_id'] });
    for (const row of rows) {
      if (row.woocommerce_product_id) productIds.push(Number(row.woocommerce_product_id));
      else missing.push(`${row[label]} (${kind})`);
    }
  }
  return { productIds: [...new Set(productIds)], missing, restricted: groups.some(([, ids]) => ids.length > 0) };
};

/** True when students can use the coupon right now (active, started, not expired). */
export const isLive = (coupon, now = new Date()) =>
  coupon.status === 'active' && new Date(coupon.start_at || 0) <= now && new Date(coupon.expires_at) > now;

const wcDate = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, '');

/** The WooCommerce coupon body for an LMS coupon (pure). */
export const toWooCoupon = (coupon, productIds, now = new Date()) => {
  const live = isLive(coupon, now);
  return {
    code: coupon.code,
    description: coupon.description || '',
    discount_type: coupon.discount_type === 'percentage' ? 'percent' : 'fixed_cart',
    amount: Number(coupon.discount_value).toFixed(2),
    individual_use: Boolean(coupon.individual_use),
    product_ids: productIds,
    usage_limit: coupon.usage_limit ?? null,
    usage_limit_per_user: coupon.usage_limit_per_user ?? null,
    minimum_amount: coupon.minimum_order_amount !== null && coupon.minimum_order_amount !== undefined ? Number(coupon.minimum_order_amount).toFixed(2) : '',
    // Not usable yet / any more: a draft with yesterday's expiry, so it is refused even where drafts are not checked.
    date_expires_gmt: live ? wcDate(coupon.expires_at) : wcDate(new Date(now.getTime() - 86400000)),
    status: live ? 'publish' : 'draft',
    meta_data: [{ key: '_atv_lms_coupon_id', value: String(coupon.id) }]
  };
};

const storeReady = async () => (await isWooCommerceEnabled()) && (await isApiConfigured());

/**
 * Creates or updates the coupon in WooCommerce. Never throws: the result says what happened and the coupon row
 * keeps the last error so the admin page can show it.
 *   { skipped: 'store_off' } | { synced: true, woocommerce_coupon_id } | { error }
 */
export const syncCouponToStore = async (coupon) => {
  if (!(await storeReady())) return { skipped: 'store_off' };
  try {
    const { productIds, missing, restricted } = await resolveProducts(coupon);
    if (missing.length) throw new Error(`No store product yet for: ${missing.join(', ')}. Create the store product first.`);
    if (restricted && !productIds.length) throw new Error('None of the chosen items has a store product.');
    const body = toWooCoupon(coupon, productIds);

    let wc = null;
    if (coupon.woocommerce_coupon_id) {
      try {
        wc = await wcUpdateCoupon(coupon.woocommerce_coupon_id, body);
      } catch (error) {
        if (error.statusCode !== 404) throw error; // deleted in WooCommerce: create it again
      }
    }
    if (!wc) {
      // A coupon with this code may already exist in WooCommerce (made there by hand): take it over.
      const existing = await findCouponByCode(coupon.code);
      if (existing) {
        const other = await Coupon.findOne({ where: { woocommerce_coupon_id: existing.id, id: { [Op.ne]: coupon.id } }, attributes: ['id', 'code'] });
        if (other) throw new Error(`WooCommerce coupon ${existing.code} is already linked to LMS coupon ${other.code}.`);
      }
      wc = existing ? await wcUpdateCoupon(existing.id, body) : await wcCreateCoupon(body);
    }
    await coupon.update({
      woocommerce_coupon_id: wc.id,
      woocommerce_usage_count: Number(wc.usage_count) || 0,
      woocommerce_synced_at: new Date(),
      woocommerce_sync_error: null
    });
    return { synced: true, woocommerce_coupon_id: wc.id };
  } catch (error) {
    const message = String(error.message || error).slice(0, 500);
    console.error(`${LOG} coupon=${coupon.code} ${message}`);
    await coupon.update({ woocommerce_sync_error: message }).catch(() => {});
    return { error: message };
  }
};

/** Removes the WooCommerce coupon of an LMS coupon that is being deleted. Throws when the store refuses. */
export const deleteCouponFromStore = async (coupon) => {
  if (!coupon.woocommerce_coupon_id || !(await storeReady())) return { skipped: true };
  try {
    await wcDeleteCoupon(coupon.woocommerce_coupon_id);
  } catch (error) {
    if (error.statusCode !== 404) throw error;
  }
  return { deleted: true };
};

/**
 * Scheduler: pushes coupons whose start time has arrived (WooCommerce has no start date), coupons that just
 * expired, and retries failed pushes. Small batches; safe to run every few minutes.
 */
export const syncDueCoupons = async () => {
  if (!(await storeReady())) return { skipped: 'store_off' };
  const now = new Date();
  const due = await Coupon.findAll({
    where: {
      [Op.or]: [
        // started since the last push
        { status: 'active', woocommerce_coupon_id: { [Op.ne]: null }, start_at: { [Op.lte]: now }, woocommerce_synced_at: { [Op.lt]: Coupon.sequelize.col('start_at') } },
        // expired by the scheduler since the last push
        { status: 'expired', woocommerce_coupon_id: { [Op.ne]: null }, woocommerce_synced_at: { [Op.lt]: Coupon.sequelize.col('expires_at') } },
        // last push failed: retry about once an hour (older coupons made before the store sync are only pushed when saved)
        { woocommerce_sync_error: { [Op.ne]: null }, status: { [Op.in]: ['active', 'inactive'] }, updated_at: { [Op.lt]: new Date(now.getTime() - 3600000) } }
      ]
    },
    order: [['updated_at', 'ASC']],
    limit: 20
  });
  let synced = 0;
  for (const coupon of due) if ((await syncCouponToStore(coupon)).synced) synced += 1;
  return { checked: due.length, synced };
};

export default { syncCouponToStore, deleteCouponFromStore, syncDueCoupons, toWooCoupon, resolveProducts, isLive };
