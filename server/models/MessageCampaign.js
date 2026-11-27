import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';

/**
 * One send: an admin message to students (now or scheduled), or one round of automatic
 * reminders (kind = automatic, event = mc_day_before ...). See services/messagingService.js.
 */
export class MessageCampaign extends Model {}

MessageCampaign.init(
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    kind: { type: DataTypes.ENUM('broadcast', 'automatic'), allowNull: false, defaultValue: 'broadcast' },
    event: { type: DataTypes.STRING(40), allowNull: true },
    audience_type: { type: DataTypes.ENUM('course', 'store_plan', 'master_class', 'all_students', 'live_class'), allowNull: false },
    audience_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    audience_label: { type: DataTypes.STRING(255), allowNull: true },
    selection: { type: DataTypes.ENUM('all', 'selected'), allowNull: false, defaultValue: 'all' },
    channels: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'email' },
    subject: { type: DataTypes.STRING(255), allowNull: true },
    message: { type: DataTypes.TEXT, allowNull: true },
    whatsapp_template: { type: DataTypes.STRING(120), allowNull: true },
    whatsapp_language: { type: DataTypes.STRING(15), allowNull: true },
    whatsapp_params: { type: DataTypes.JSON, allowNull: true },
    scheduled_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    status: { type: DataTypes.ENUM('scheduled', 'sending', 'sent', 'partial', 'failed', 'cancelled'), allowNull: false, defaultValue: 'scheduled' },
    total_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    sent_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    failed_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    skipped_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
    created_by: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    finished_at: { type: DataTypes.DATE, allowNull: true }
  },
  { sequelize, tableName: 'message_campaigns', timestamps: true, underscored: true }
);

export default MessageCampaign;
