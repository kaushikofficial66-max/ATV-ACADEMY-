import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/database.js';
import { jsonColumn } from '../utils/jsonColumn.js';

export class Coupon extends Model {}

Coupon.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      primaryKey: true,
      autoIncrement: true
    },
    code: {
      type: DataTypes.STRING(50),
      allowNull: false,
      unique: true
    },
    description: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    discount_type: {
      type: DataTypes.ENUM('percentage', 'fixed'),
      defaultValue: 'percentage'
    },
    discount_value: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false
    },
    minimum_order_amount: {
      type: DataTypes.DECIMAL(10, 2),
      defaultValue: 0.00
    },
    maximum_discount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true
    },
    usage_limit: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true
    },
    usage_count: {
      type: DataTypes.INTEGER.UNSIGNED,
      defaultValue: 0
    },
    start_at: {
      type: DataTypes.DATE,
      allowNull: true
    },
    expires_at: {
      type: DataTypes.DATE,
      allowNull: true
    },
    status: {
      type: DataTypes.ENUM('active', 'inactive', 'expired'),
      defaultValue: 'active'
    },
    created_by: {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: true
    },
    // What the coupon applies to (all empty = every product / course). See couponStoreService.js
    course_ids: jsonColumn('course_ids'),
    store_plan_ids: jsonColumn('store_plan_ids'),
    master_class_ids: jsonColumn('master_class_ids'),
    usage_limit_per_user: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    // "Individual use only": cannot be combined with other coupons
    individual_use: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // The WooCommerce coupon created from this one (the LMS is the source of truth and overwrites it on save)
    woocommerce_coupon_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true, unique: true },
    woocommerce_usage_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    woocommerce_synced_at: { type: DataTypes.DATE, allowNull: true },
    woocommerce_sync_error: { type: DataTypes.STRING(500), allowNull: true }
  },
  {
    sequelize,
    tableName: 'coupons',
    timestamps: true,
    underscored: true
  }
);

export default Coupon;
