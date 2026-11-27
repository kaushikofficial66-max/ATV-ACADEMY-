import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';

/** One message to one person on one channel (queue row + delivery report). See services/messagingService.js. */
export class MessageDelivery extends Model {}

MessageDelivery.init(
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    campaign_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    channel: { type: DataTypes.ENUM('email', 'whatsapp'), allowNull: false },
    user_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    registration_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    name: { type: DataTypes.STRING(255), allowNull: true },
    to_address: { type: DataTypes.STRING(255), allowNull: true },
    status: {
      type: DataTypes.ENUM('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled'),
      allowNull: false,
      defaultValue: 'queued'
    },
    provider_message_id: { type: DataTypes.STRING(255), allowNull: true },
    error: { type: DataTypes.STRING(500), allowNull: true },
    attempts: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
    // Automatic messages: one row per (event, person, channel, class time) - a second insert is ignored.
    dedupe_key: { type: DataTypes.STRING(191), allowNull: true, unique: true },
    // Values for the message text: { first_name, title, when, link, ... }
    context: { type: DataTypes.JSON, allowNull: true },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    delivered_at: { type: DataTypes.DATE, allowNull: true },
    read_at: { type: DataTypes.DATE, allowNull: true }
  },
  { sequelize, tableName: 'message_deliveries', timestamps: true, underscored: true }
);

export default MessageDelivery;
