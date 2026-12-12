/**
 * Desk presence for the Curator inbox: "Desk online" when someone on the desk used the system in the last
 * 10 minutes, otherwise "away"; and the typing indicator in a conversation (the desk's reply box reports typing,
 * the Curator's conversation shows the dots for 8 seconds).
 * lastSeenAt is written on the staff member at most once a minute; typing is kept in memory only.
 */
const User = require('../models/User');

const ONLINE_MS = 10 * 60 * 1000;
const TYPING_MS = 8 * 1000;
const lastWrite = new Map();
const typing = new Map();

/** Called on every signed-in desk request (middleware). */
function touch(user) {
  if (!user || user.role === 'agent') return;
  const id = String(user._id);
  const now = Date.now();
  if (now - (lastWrite.get(id) || 0) < 60 * 1000) return;
  lastWrite.set(id, now);
  User.updateOne({ _id: user._id }, { $set: { lastSeenAt: new Date(now) } }).catch(() => {});
}

let cache = { at: 0, status: 'away' };
async function status() {
  if (Date.now() - cache.at < 30 * 1000) return cache.status;
  const since = new Date(Date.now() - ONLINE_MS);
  const online = await User.exists({ role: { $in: ['super_admin', 'admin', 'operations', 'finance'] }, isActive: { $ne: false }, lastSeenAt: { $gte: since } }).catch(() => null);
  cache = { at: Date.now(), status: online ? 'online' : 'away' };
  return cache.status;
}

const keyOf = (k) => String(k || '').trim().toUpperCase();
function setTyping(key) {
  typing.set(keyOf(key), Date.now());
  if (typing.size > 2000) {
    const cut = Date.now() - TYPING_MS;
    for (const [k, at] of typing) if (at < cut) typing.delete(k);
  }
}
function clearTyping(key) {
  typing.delete(keyOf(key));
}
function isTyping(key) {
  const at = typing.get(keyOf(key));
  return Boolean(at && Date.now() - at < TYPING_MS);
}

module.exports = { touch, status, setTyping, clearTyping, isTyping };
