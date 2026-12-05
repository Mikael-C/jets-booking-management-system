const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema(
  {
    accountNumber: {
      type: String,
      unique: true,
      index: true,
    },
    fullName: { type: String, required: true, trim: true },
    prefix: { type: String, default: '', trim: true },
    firstName: { type: String, default: '', trim: true },
    middleName1: { type: String, default: '', trim: true },
    middleName2: { type: String, default: '', trim: true },
    lastName1: { type: String, default: '', trim: true },
    lastName2: { type: String, default: '', trim: true },
    suffix: { type: String, default: '', trim: true },
    title: { type: String, default: '', trim: true },
    companyName: { type: String, default: '', trim: true },
    streetAddress: { type: String, default: '' },
    cityPostalCountry: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    vatNumber: { type: String, default: '' },
    totalBookings: { type: Number, default: 0 },
    totalSpend: { type: Number, default: 0 },
    vipTier: {
      type: String,
      enum: ['Ultra HNWI', 'Corporate Executive', 'Family Office', 'Private VIP', 'Standard'],
      default: 'Standard',
    },
    preferredJetCategory: {
      type: String,
      default: 'any',
    },
    notes: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    tags: [String],
    lastBookingDate: { type: Date, default: null },
    // Curator portal: clients a Curator added or linked; only they and the desk see them
    curatorEmails: { type: [String], default: [], index: true },
    clientType: { type: String, enum: ['company', 'person'], default: 'company' },
    authorisedPersonName: { type: String, default: '' },
    assistantName: { type: String, default: '' },
    assistantEmail: { type: String, default: '' },
    whatsapp: { type: String, default: '' },
    documentsTo: { type: String, default: 'owner' },
    // Account CRM (Curator and desk): people who may act for the account, notes and preferences
    authorisedPersons: { type: [mongoose.Schema.Types.Mixed], default: [] },
    crmNotes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    preferences: { type: mongoose.Schema.Types.Mixed, default: {} },
    keyDates: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

clientSchema.index({ fullName: 'text', companyName: 'text', email: 'text' });
clientSchema.index({ vipTier: 1 });

clientSchema.pre('validate', async function (next) {
  if (this.isNew && !this.accountNumber) {
    const { generateAccountNumber } = require('../utils/generateId');
    this.accountNumber = await generateAccountNumber();
  }
  next();
});

clientSchema.pre('save', function (next) {
  if (!this.isNew && this.isModified('accountNumber')) {
    return next(new Error('Account number is permanent and cannot be modified.'));
  }
  next();
});

const Client = mongoose.model('Client', clientSchema);
module.exports = Client;
