import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';

/** A paid seat in a master class. One per (master class, buyer email). */
export class MasterClassRegistration extends Model {}

MasterClassRegistration.init(
  {
    id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
    master_class_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: false },
    user_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    email: { type: DataTypes.STRING(255), allowNull: false },
    name: { type: DataTypes.STRING(255), allowNull: true },
    phone: { type: DataTypes.STRING(20), allowNull: true },
    order_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
    external_order_id: { type: DataTypes.STRING(64), allowNull: true },
    amount_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.ENUM('registered', 'cancelled', 'refunded'), allowNull: false, defaultValue: 'registered' },
    confirmation_sent_at: { type: DataTypes.DATE, allowNull: true }
  },
  { sequelize, tableName: 'master_class_registrations', timestamps: true, underscored: true }
);

export default MasterClassRegistration;
