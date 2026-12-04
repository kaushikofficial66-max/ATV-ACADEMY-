-- Live DB upgrade (2026-12-04): applies migrations 017, 018, 019 to api_anta1_lms_db.
-- Tested on a copy of the live dump: applies cleanly, safe to run twice. TAKE A BACKUP FIRST.

-- ============================================================
-- 017 - Meeting platforms (Zoom / webinar.gg / own link) and email + WhatsApp messaging.
--
-- live_classes.meeting_provider / meeting_type   which platform hosts the class. The existing
--   zoom_meeting_id / zoom_join_url / zoom_start_url columns keep the room id and links for every
--   platform (named after Zoom for history).
-- live_classes.external_recording_url            MP4 link of a recording made outside Zoom
--   (sent by webinar.gg or pasted by an admin) - copied to Vimeo like Zoom recordings.
-- master_classes.meeting_*  / host_url           the same for master classes, plus reminder options.
-- message_campaigns   one send: an admin message to students (now or scheduled), or one automatic
--                     reminder round (master class / live class).
-- message_deliveries  one message to one person on one channel. dedupe_key makes every automatic
--                     message go out at most once, even when the scheduler runs twice.
-- message_opt_outs    people who asked not to get WhatsApp / email updates.
-- Safe to re-run (MySQL 8 / MariaDB).
-- ============================================================

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_classes' AND COLUMN_NAME = 'meeting_provider');
SET @ddl := IF(@has = 0, "ALTER TABLE live_classes ADD COLUMN meeting_provider ENUM('zoom','webinar_gg','manual') NOT NULL DEFAULT 'zoom' AFTER timezone", 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_classes' AND COLUMN_NAME = 'meeting_type');
SET @ddl := IF(@has = 0, "ALTER TABLE live_classes ADD COLUMN meeting_type ENUM('meeting','webinar') NOT NULL DEFAULT 'meeting' AFTER meeting_provider", 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'live_classes' AND COLUMN_NAME = 'external_recording_url');
SET @ddl := IF(@has = 0, 'ALTER TABLE live_classes ADD COLUMN external_recording_url VARCHAR(1000) NULL AFTER recording_checked_at', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Classes created before this migration with a pasted link (no Zoom meeting id) are "own link" classes.
UPDATE live_classes SET meeting_provider = 'manual' WHERE meeting_provider = 'zoom' AND (zoom_meeting_id IS NULL OR zoom_meeting_id = '') AND zoom_join_url IS NOT NULL;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'meeting_provider');
SET @ddl := IF(@has = 0, "ALTER TABLE master_classes ADD COLUMN meeting_provider ENUM('zoom','webinar_gg','manual') NOT NULL DEFAULT 'manual' AFTER join_url", 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'meeting_type');
SET @ddl := IF(@has = 0, "ALTER TABLE master_classes ADD COLUMN meeting_type ENUM('meeting','webinar') NOT NULL DEFAULT 'webinar' AFTER meeting_provider", 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'meeting_id');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN meeting_id VARCHAR(100) NULL AFTER meeting_type', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'host_url');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN host_url VARCHAR(1000) NULL AFTER meeting_id', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'meeting_error');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN meeting_error VARCHAR(500) NULL AFTER host_url', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'remind_day_before');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN remind_day_before TINYINT(1) NOT NULL DEFAULT 1 AFTER meeting_error', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'remind_before_start');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN remind_before_start TINYINT(1) NOT NULL DEFAULT 1 AFTER remind_day_before', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_classes' AND COLUMN_NAME = 'remind_minutes');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_classes ADD COLUMN remind_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15 AFTER remind_before_start', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS message_campaigns (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('broadcast','automatic') NOT NULL DEFAULT 'broadcast',
  event VARCHAR(40) NULL,
  audience_type ENUM('course','store_plan','master_class','all_students','live_class') NOT NULL,
  audience_id BIGINT UNSIGNED NULL,
  audience_label VARCHAR(255) NULL,
  selection ENUM('all','selected') NOT NULL DEFAULT 'all',
  channels VARCHAR(30) NOT NULL DEFAULT 'email',
  subject VARCHAR(255) NULL,
  message TEXT NULL,
  whatsapp_template VARCHAR(120) NULL,
  whatsapp_language VARCHAR(15) NULL,
  whatsapp_params JSON NULL,
  scheduled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status ENUM('scheduled','sending','sent','partial','failed','cancelled') NOT NULL DEFAULT 'scheduled',
  total_count INT UNSIGNED NOT NULL DEFAULT 0,
  sent_count INT UNSIGNED NOT NULL DEFAULT 0,
  failed_count INT UNSIGNED NOT NULL DEFAULT 0,
  skipped_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_by BIGINT UNSIGNED NULL,
  finished_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_message_campaigns_status (status, scheduled_at),
  INDEX idx_message_campaigns_audience (audience_type, audience_id),
  INDEX idx_message_campaigns_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS message_deliveries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  campaign_id BIGINT UNSIGNED NOT NULL,
  channel ENUM('email','whatsapp') NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  registration_id BIGINT UNSIGNED NULL,
  name VARCHAR(255) NULL,
  to_address VARCHAR(255) NULL,
  status ENUM('queued','sending','sent','delivered','read','failed','skipped','cancelled') NOT NULL DEFAULT 'queued',
  provider_message_id VARCHAR(255) NULL,
  error VARCHAR(500) NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  dedupe_key VARCHAR(191) NULL,
  context JSON NULL,
  sent_at DATETIME NULL,
  delivered_at DATETIME NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_message_deliveries_dedupe (dedupe_key),
  INDEX idx_message_deliveries_campaign (campaign_id, status),
  INDEX idx_message_deliveries_queue (status, id),
  INDEX idx_message_deliveries_provider (provider_message_id),
  INDEX idx_message_deliveries_registration (registration_id),
  CONSTRAINT fk_message_deliveries_campaign FOREIGN KEY (campaign_id) REFERENCES message_campaigns (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS message_opt_outs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel ENUM('email','whatsapp') NOT NULL,
  address VARCHAR(255) NOT NULL,
  reason VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_message_opt_outs (channel, address)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- ============================================================
-- 018 - Coupons for chosen courses / store plans / master classes, kept in sync with WooCommerce.
--
-- coupons.course_ids / store_plan_ids / master_class_ids   JSON arrays; all empty = whole store
-- coupons.usage_limit_per_user, individual_use               same meaning as in WooCommerce
-- coupons.woocommerce_coupon_id                              the WooCommerce coupon created from this one
-- coupons.woocommerce_usage_count                            times used on the store (read back on each sync)
-- coupons.woocommerce_synced_at / woocommerce_sync_error     last successful push / last failure
-- Safe to re-run (MySQL 8 / MariaDB).
-- ============================================================

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'course_ids');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN course_ids LONGTEXT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'store_plan_ids');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN store_plan_ids LONGTEXT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'master_class_ids');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN master_class_ids LONGTEXT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'usage_limit_per_user');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN usage_limit_per_user INT UNSIGNED NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'individual_use');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN individual_use TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'woocommerce_coupon_id');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN woocommerce_coupon_id BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'woocommerce_usage_count');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN woocommerce_usage_count INT UNSIGNED NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'woocommerce_synced_at');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN woocommerce_synced_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND COLUMN_NAME = 'woocommerce_sync_error');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD COLUMN woocommerce_sync_error VARCHAR(500) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons' AND INDEX_NAME = 'uq_coupons_wc_coupon');
SET @ddl := IF(@has = 0, 'ALTER TABLE coupons ADD UNIQUE KEY uq_coupons_wc_coupon (woocommerce_coupon_id)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
-- ============================================================
-- 019 - GST invoices for master class seats.
--
-- A master class buyer has no LMS account and no LMS order, so the invoice is kept on the seat itself
-- (master_class_registrations). It uses the same number series as course invoices (ATV/2627/0001) and is
-- part of the GST exports (services/gstReportService.js).
--
-- order_number                               WooCommerce order number, printed on the invoice
-- billing_state / _state_code / _city / _postcode   from the WooCommerce billing address (place of supply)
-- invoice_number / invoice_issued_at / invoice_sent_at   same meaning as on orders
-- Safe to re-run (MySQL 8 / MariaDB).
-- ============================================================

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'order_number');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN order_number VARCHAR(100) NULL AFTER external_order_id', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'billing_state');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN billing_state VARCHAR(100) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'billing_state_code');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN billing_state_code VARCHAR(5) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'billing_city');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN billing_city VARCHAR(100) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'billing_postcode');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN billing_postcode VARCHAR(12) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'invoice_number');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN invoice_number VARCHAR(40) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'invoice_issued_at');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN invoice_issued_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND COLUMN_NAME = 'invoice_sent_at');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD COLUMN invoice_sent_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND INDEX_NAME = 'uq_mc_registrations_invoice_number');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD UNIQUE KEY uq_mc_registrations_invoice_number (invoice_number)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'master_class_registrations' AND INDEX_NAME = 'idx_mc_registrations_invoice_issued');
SET @ddl := IF(@has = 0, 'ALTER TABLE master_class_registrations ADD KEY idx_mc_registrations_invoice_issued (invoice_issued_at)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
