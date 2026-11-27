import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';

/** Someone who asked not to receive WhatsApp (phone digits) or email (lower-case address) messages. */
export class MessageOptOut extends Model {}

MessageOptOut.init(
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    channel: { type: DataTypes.ENUM('email', 'whatsapp'), allowNull: false },
    address: { type: DataTypes.STRING(255), allowNull: false },
    reason: { type: DataTypes.STRING(255), allowNull: true }
  },
  { sequelize, tableName: 'message_opt_outs', timestamps: true, underscored: true }
);

export default MessageOptOut;
