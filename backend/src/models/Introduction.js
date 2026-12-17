const mongoose = require('mongoose');

/**
 * A client introduced by a Patron (build pack §7, prototype "Introductions"): either a card scan
 * ("send me to the desk") or "Introduce a client" from the Curator portal. The desk contacts the client and builds
 * the request; the Curator is credited for the client's first 3 bookings, and a rescan starts a fresh 3.
 */
const introductionSchema = new mongoose.Schema(
  {
    curatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    curatorEmail: { type: String, required: true, lowercase: true, index: true },
    curatorName: { type: String, default: '' },
    source: { type: String, enum: ['scan', 'curator'], default: 'scan' },
    code: { type: String, default: '' },
    clientName: { type: String, required: true, trim: true },
    phone: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true, lowercase: true },
    need: { type: String, default: '', trim: true },
    status: { type: String, enum: ['new', 'contacted', 'request', 'closed'], default: 'new', index: true },
    requestRef: { type: String, default: '' },
    handledBy: { type: String, default: '' },
    handledAt: { type: Date, default: null },
    windowBookings: { type: Number, default: 3 },
    // The Patron's rules when the introduction was made (services/introRules.js)
    rescanFresh: { type: Boolean, default: true },
    goesTo: { type: String, enum: ['desk', 'curator'], default: 'desk' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Introduction', introductionSchema);
