const { v4: uuidv4 } = require('uuid');
const Client = require('../models/Client');
const { getNextFeSequence, extractFeToken } = require('../services/bookingIdentifiers');

const pad = (n, len = 4) => String(n).padStart(len, '0');

const generateTripNumber = async (token) => {
  const feToken = extractFeToken(token) || await getNextFeSequence();
  return `TRI-${feToken}`;
};

const generateRequestNumber = async (token) => {
  const feToken = extractFeToken(token) || await getNextFeSequence();
  return `REQ-${feToken}`;
};

// The next free account number. It was "number of clients + 1", which hands out a number already in use as soon
// as any client has been deleted (a Curator's new client then showed under another client's account).
const generateAccountNumber = async () => {
  const rows = await Client.find({ accountNumber: /^ACC-\d+$/ }).select('accountNumber').lean().catch(() => []);
  const used = new Set(rows.map((r) => String(r.accountNumber || '').toUpperCase()));
  let n = rows.reduce((max, r) => Math.max(max, parseInt(String(r.accountNumber).slice(4), 10) || 0), 0) + 1;
  // Accounts made on the desk's Accounts page use their own numbers: skip any that is taken there too
  let AccountPreference = null;
  try {
    AccountPreference = require('../models/AccountPreference');
  } catch {
    AccountPreference = null;
  }
  for (let guard = 0; guard < 1000; guard += 1, n += 1) {
    const candidate = `ACC-${pad(n, 5)}`;
    if (used.has(candidate)) continue;
    const clash = await Client.exists({ accountNumber: candidate }).catch(() => null);
    if (clash) continue;
    if (AccountPreference) {
      const pref = await AccountPreference.exists({ accountNumber: candidate }).catch(() => null);
      if (pref) continue;
    }
    return candidate;
  }
  return `ACC-${Date.now().toString().slice(-7)}`;
};

const generateInvoiceNumber = (tripNumber, version = 1) => {
  const feToken = extractFeToken(tripNumber) || 'FE001';
  return `INV-${feToken}-${String(version).padStart(2, '0')}`;
};

const generateQuoteNumber = (tripNumber, version = 1) => {
  const feToken = extractFeToken(tripNumber) || 'FE001';
  return `QUO-${feToken}${version > 1 ? `-${String(version).padStart(2, '0')}` : ''}`;
};

const generateShortId = () => uuidv4().split('-')[0].toUpperCase();

const generateDocumentId = () => uuidv4().replace(/-/g, '').slice(0, 16).toUpperCase();

module.exports = {
  generateTripNumber,
  generateRequestNumber,
  generateAccountNumber,
  generateInvoiceNumber,
  generateQuoteNumber,
  generateShortId,
  generateDocumentId,
};
