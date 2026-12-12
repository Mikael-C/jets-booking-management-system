const mongoose = require('mongoose');

/**
 * A secure link to one trip document, made by the Curator in the app's share sheet (build pack › Sharing):
 * a long random token, ends 7 days after the trip's last flight, can be revoked. Opening it streams the PDF.
 */
const documentLinkSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    tripToken: { type: String, default: '', index: true },
    docType: { type: String, default: '' },
    ref: { type: String, default: '' },
    file: { type: String, default: '' },
    createdBy: { type: String, default: '' },
    createdByEmail: { type: String, default: '', lowercase: true, index: true },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: String, default: '' },
    views: { type: Number, default: 0 },
    lastViewedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('DocumentLink', documentLinkSchema);
