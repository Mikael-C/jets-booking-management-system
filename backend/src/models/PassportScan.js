const mongoose = require('mongoose');

/**
 * A passport photo taken in the app (Scan passport). The photo goes to the passenger record for the desk to
 * read and verify; nothing is read from it automatically. Kept apart from the trip so lists stay light.
 */
const passportScanSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    tripToken: { type: String, default: '', index: true },
    personKey: { type: String, default: '' },
    personName: { type: String, default: '' },
    fileName: { type: String, default: 'passport.jpg' },
    image: { type: String, required: true, select: false },
    bytes: { type: Number, default: 0 },
    uploadedBy: { type: String, default: '' },
    uploadedByEmail: { type: String, default: '', lowercase: true },
    status: { type: String, enum: ['new', 'verified', 'rejected'], default: 'new', index: true },
    verifiedBy: { type: String, default: '' },
    verifiedAt: { type: Date, default: null },
    note: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('PassportScan', passportScanSchema);
