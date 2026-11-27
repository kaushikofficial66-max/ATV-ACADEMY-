import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';

/**
 * A one-off paid live event sold as its own WooCommerce product
 * (see database/migrations/016_master_classes.sql and services/masterClassService.js).
 */
export class MasterClass extends Model {}

MasterClass.init(
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    title: { type: DataTypes.STRING(255), allowNull: false },
    slug: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    short_description: { type: DataTypes.STRING(500), allowNull: true },
    content: { type: DataTypes.TEXT('long'), allowNull: true },
    image_url: { type: DataTypes.STRING(500), allowNull: true },
    start_at: { type: DataTypes.DATE, allowNull: false },
    end_at: { type: DataTypes.DATE, allowNull: true },
    timezone: { type: DataTypes.STRING(100), allowNull: false, defaultValue: 'Asia/Kolkata' },
    price: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    discount_price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    capacity: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    join_url: { type: DataTypes.STRING(500), allowNull: true },
    // Platform of the live session: a Zoom / webinar.gg room created by the LMS, or the pasted join_url (manual).
    meeting_provider: { type: DataTypes.ENUM('zoom', 'webinar_gg', 'manual'), allowNull: false, defaultValue: 'manual' },
    meeting_type: { type: DataTypes.ENUM('meeting', 'webinar'), allowNull: false, defaultValue: 'webinar' },
    meeting_id: { type: DataTypes.STRING(100), allowNull: true },
    host_url: { type: DataTypes.STRING(1000), allowNull: true },
    meeting_error: { type: DataTypes.STRING(500), allowNull: true },
    // Automatic email + WhatsApp reminders to buyers (see services/messagingService.js).
    remind_day_before: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    remind_before_start: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    remind_minutes: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 15 },
    status: { type: DataTypes.ENUM('draft', 'published', 'cancelled'), allowNull: false, defaultValue: 'draft' },
    woocommerce_product_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true, unique: true },
    woocommerce_product_status: { type: DataTypes.STRING(20), allowNull: true },
    woocommerce_product_url: { type: DataTypes.STRING(500), allowNull: true },
    woocommerce_sync_error: { type: DataTypes.STRING(500), allowNull: true },
    created_by: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }
  },
  { sequelize, tableName: 'master_classes', timestamps: true, underscored: true }
);

export default MasterClass;
