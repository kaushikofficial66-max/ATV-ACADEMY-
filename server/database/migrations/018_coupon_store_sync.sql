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
