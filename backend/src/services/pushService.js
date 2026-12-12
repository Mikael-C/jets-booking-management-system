/**
 * Push notifications to the OrbAero Curator app (Expo push service).
 *   register(userId, token, platform)   keeps the phone's Expo push token on the Curator (up to 5 phones)
 *   unregister(userId, token)           sign-out on a phone
 *   sendToUser(userId, { title, body, path })
 * Every push carries data.path, the app screen to open (e.g. /requests/REQ-FE1234, /trips/FE1234?tab=payment,
 * /inbox/REQ-FE1234, /wallet, /referral). Texts never carry passport data or prices. Tokens Expo reports as no
 * longer registered are removed. Best effort: a failed push never fails the action that caused it.
 * Set EXPO_ACCESS_TOKEN when the Expo project requires authenticated pushes.
 */
const axios = require('axios');
const User = require('../models/User');
const logger = require('../middleware/logger');

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const isExpoToken = (t) => /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(String(t || ''));

async function register(userId, token, platform) {
  const t = String(token || '').trim();
  if (!isExpoToken(t)) {
    const err = new Error('This is not an Expo push token.');
    err.status = 400;
    throw err;
  }
  const user = await User.findById(userId).select('+pushTokens');
  if (!user) return false;
  const rest = (user.pushTokens || []).filter((x) => x && x.token !== t);
  user.pushTokens = [...rest, { token: t, platform: String(platform || '').slice(0, 20), updatedAt: new Date() }].slice(-5);
  // The same phone signed in as someone else before: it now belongs to this Curator only
  await User.updateMany({ _id: { $ne: user._id }, 'pushTokens.token': t }, { $pull: { pushTokens: { token: t } } }).catch(() => {});
  await user.save();
  return true;
}

async function unregister(userId, token) {
  const t = String(token || '').trim();
  if (!t) return;
  await User.updateOne({ _id: userId }, { $pull: { pushTokens: { token: t } } }).catch(() => {});
}

/** The app path for a portal link ("/agent/trips/FE1234" → "/trips/FE1234"); the app understands both. */
function appPath(link, ref = '') {
  const raw = String(link || '').trim();
  const r = String(ref || '').trim();
  const token = (r.match(/([A-Z]{2}\d{3,6})/i) || [])[1];
  // A list link plus the record it is about opens the record itself
  if (/^\/agent\/messages\/?$/.test(raw) && r) return `/inbox/${encodeURIComponent(/^general$/i.test(r) ? 'GEN' : r)}`;
  if (/^\/agent\/trips\/?$/.test(raw) && token) return `/trips/${token.toUpperCase()}`;
  if (/^\/agent\/earnings\/?$/.test(raw)) return '/wallet';
  if (!raw) return '/';
  const [p, q = ''] = raw.split('?');
  const parts = p.split('/').filter(Boolean);
  if (parts[0] !== 'agent') return raw;
  const [, section, id] = parts;
  const params = new URLSearchParams(q);
  switch (section) {
    case 'requests':
      return id ? `/requests/${id}` : '/requests';
    case 'quotes':
      return id ? `/agent/quotes/${id}` : '/requests';
    case 'trips':
      return id ? `/trips/${id}${q ? `?${q}` : ''}` : '/trips';
    case 'messages':
      return params.get('about') ? `/inbox/${encodeURIComponent(params.get('about'))}` : '/inbox';
    case 'tokens':
    case 'wallet':
      return '/wallet';
    case 'introductions':
    case 'referral':
      return '/referral';
    default:
      return raw;
  }
}

async function sendToUser(userId, { title, body, path, ref = '' }) {
  try {
    const user = await User.findById(userId).select('+pushTokens role isActive').lean();
    if (!user || user.isActive === false || user.role !== 'agent') return 0;
    const tokens = (user.pushTokens || []).map((x) => x.token).filter(isExpoToken);
    if (!tokens.length) return 0;
    const messages = tokens.map((to) => ({
      to,
      title: String(title || 'OrbAero').slice(0, 120),
      body: String(body || '').slice(0, 240),
      sound: 'default',
      channelId: 'default',
      data: { path: appPath(path, ref) }
    }));
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    const res = await axios.post(EXPO_URL, messages, { headers, timeout: 8000 });
    const tickets = (res.data && res.data.data) || [];
    const dead = tickets
      .map((t, i) => (t && t.status === 'error' && t.details && t.details.error === 'DeviceNotRegistered' ? tokens[i] : null))
      .filter(Boolean);
    if (dead.length) await User.updateOne({ _id: userId }, { $pull: { pushTokens: { token: { $in: dead } } } }).catch(() => {});
    return tokens.length - dead.length;
  } catch (err) {
    logger.warn(`Push not sent: ${err.message}`);
    return 0;
  }
}

module.exports = { register, unregister, sendToUser, appPath, isExpoToken };
