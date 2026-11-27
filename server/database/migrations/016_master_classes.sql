-- ============================================================
-- 016 - Master classes: one-off paid live events sold on antarikshtv.com.
--
-- Separate from courses / live_classes. Admin creates one here; the LMS creates a WooCommerce
-- product for it (SKU atv-masterclass-<id>); the WordPress site lists it from the signed
-- /integrations/site/master-classes feed. A paid store order for that product creates a
-- master_class_registrations row (buyer name/email - no LMS account needed).
-- Safe to re-run (MySQL 8 / MariaDB).
-- ============================================================

CREATE TABLE IF NOT EXISTS master_classes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  short_description VARCHAR(500) NULL,
  content LONGTEXT NULL,
  image_url VARCHAR(500) NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NULL,
  timezone VARCHAR(100) NOT NULL DEFAULT 'Asia/Kolkata',
  price DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  discount_price DECIMAL(10,2) NULL,
  capacity INT UNSIGNED NULL,
  join_url VARCHAR(500) NULL,
  status ENUM('draft','published','cancelled') NOT NULL DEFAULT 'draft',
  woocommerce_product_id BIGINT UNSIGNED NULL,
  woocommerce_product_status VARCHAR(20) NULL,
  woocommerce_product_url VARCHAR(500) NULL,
  woocommerce_sync_error VARCHAR(500) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_master_classes_slug (slug),
  UNIQUE KEY uq_master_classes_product (woocommerce_product_id),
  INDEX idx_master_classes_status_start (status, start_at)
);

CREATE TABLE IF NOT EXISTS master_class_registrations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  master_class_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NULL,
  phone VARCHAR(20) NULL,
  order_id BIGINT UNSIGNED NULL,
  external_order_id VARCHAR(64) NULL,
  amount_paid DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  status ENUM('registered','cancelled','refunded') NOT NULL DEFAULT 'registered',
  confirmation_sent_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcr_class_email (master_class_id, email),
  INDEX idx_mcr_order (order_id),
  CONSTRAINT fk_mcr_class FOREIGN KEY (master_class_id) REFERENCES master_classes (id) ON DELETE CASCADE
);
