-- Fix: message_campaigns / message_deliveries / message_opt_outs were created as latin1 on the live server.
-- Converts them to utf8mb4 (emojis, ₹, Hindi). Safe to run more than once.
SET FOREIGN_KEY_CHECKS = 0;
ALTER TABLE message_campaigns  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE message_deliveries CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE message_opt_outs   CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
SET FOREIGN_KEY_CHECKS = 1;
