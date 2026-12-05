const mongoose = require('mongoose');

/**
 * What the desk knows about an airport beyond the OurAirports open data:
 * its FBOs (OurAirports has none), opening and customs hours, slots, restrictions,
 * and a log of every update and verification call. Keyed by the airport code (ICAO / ident).
 */
const logSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    by: { type: String, default: '' },
    text: { type: String, default: '' },
    kind: { type: String, enum: ['update', 'verified', 'fbo'], default: 'update' },
  },
  { _id: false }
);

const airportRecordSchema = new mongoose.Schema(
  {
    icao: { type: String, required: true, unique: true, index: true, uppercase: true, trim: true },
    fbos: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    operatingHours: { type: String },
    customsHours: { type: String },
    slotsRequired: { type: Boolean },
    extensionPossibilities: { type: String },
    restrictions: { type: [String], default: undefined },
    notes: { type: String },
    lastVerifiedAt: { type: Date },
    lastVerifiedBy: { type: String },
    log: { type: [logSchema], default: [] },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AirportRecord', airportRecordSchema);
