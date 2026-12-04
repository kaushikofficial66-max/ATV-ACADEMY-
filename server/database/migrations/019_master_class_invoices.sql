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
