const mongoose = require('mongoose');

/**
 * Messaging model (build pack §12): one thread per Curator. Messages written about a request, quote or trip
 * stay on that record (tagged REQ-… / QUO-… / TRI-…); a message about nothing in particular is "General"
 * and is kept here, keyed by the Curator's email.
 */
const threadMessageSchema = new mongoose.Schema(
  {
    id: { type: String, index: true },
    threadKey: { type: String, required: true, index: true, lowercase: true, trim: true }, // Curator email
    refTag: { type: String, default: 'General' },
    sender: { type: String, default: '' },
    senderRole: { type: String, default: 'agent' },
    senderEmail: { type: String, default: '', lowercase: true, trim: true },
    message: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    readByDeskAt: { type: Date, default: null },
    readByCuratorAt: { type: Date, default: null }
  },
  { timestamps: true }
);

threadMessageSchema.index({ threadKey: 1, timestamp: 1 });

module.exports = mongoose.model('ThreadMessage', threadMessageSchema);
