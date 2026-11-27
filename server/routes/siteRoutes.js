import express from 'express';
import { listOrders, listPayments } from '../controllers/admin/adminCommerceController.js';
import { verifySiteRequest } from '../middlewares/siteSignature.js';
import { successResponse } from '../utils/apiResponse.js';
import { publicFeed, publicFeedItem } from '../services/masterClassService.js';

/**
 * Signed feed for the antarikshtv.com website (see middlewares/siteSignature.js):
 *  - read-only orders / payments for the wp-admin "LMS Orders" screen (same data as Admin > Orders / Payments)
 *  - master classes shown on the website's Master Classes page
 * Authorised by an HMAC signature instead of an admin login.
 */
const router = express.Router();

router.use(verifySiteRequest);
router.get('/orders', listOrders);
router.get('/payments', listPayments);

// GET /integrations/site/master-classes?past=1 (past classes are left out by default)
router.get('/master-classes', async (req, res) =>
  successResponse(res, { data: { master_classes: await publicFeed({ past: req.query.past === '1' }) } })
);
router.get('/master-classes/:slug', async (req, res) => successResponse(res, { data: { master_class: await publicFeedItem(req.params.slug) } }));

export default router;
