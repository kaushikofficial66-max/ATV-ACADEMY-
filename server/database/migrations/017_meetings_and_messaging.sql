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
