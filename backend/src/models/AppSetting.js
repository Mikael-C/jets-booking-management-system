const mongoose = require('mongoose');

/**
 * Settings of the whole app (company details printed on documents, margin tiers, quote validity, tokens,
 * notifications…). One document per key; the app uses the key "app". Stored as one object so new
 * sections can be added without a migration.
 */
const appSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedByEmail: { type: String, default: '' },
  },
  { timestamps: true, minimize: false }
);

module.exports = mongoose.model('AppSetting', appSettingSchema);
