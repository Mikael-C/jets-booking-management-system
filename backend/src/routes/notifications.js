const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const { authorize } = require('../middleware/auth');

/**
 * The bell (build pack §10): each person sees only their own entries, the last 30, newest first.
 * Entries without a person (old broadcast notices) are not shown.
 */
const mine = (req) => {
  const or = [];
  if (req.user && req.user._id) or.push({ userId: req.user._id });
  if (req.user && req.user.email) or.push({ userId: null, userEmail: String(req.user.email).toLowerCase() });
  return or.length ? { $or: or } : { _id: null };
};
const ALL = ['super_admin', 'admin', 'finance', 'operations', 'agent'];

// GET /api/notifications
router.get('/', authorize(...ALL), async (req, res) => {
  const { read } = req.query;
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
  const filter = { ...mine(req) };
  if (read === 'false') filter.read = false;
  if (read === 'true') filter.read = true;
  const [notifications, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
    Notification.countDocuments({ ...mine(req), read: false })
  ]);
  res.json({
    notifications: notifications.map((n) => ({
      id: String(n._id),
      title: n.title,
      message: n.message,
      link: n.link || '',
      ref: n.ref || n.entityId || '',
      event: n.event || n.type,
      priority: n.priority,
      read: Boolean(n.read),
      createdAt: n.createdAt
    })),
    unreadCount
  });
});

// PATCH /api/notifications/mark-all-read
router.patch('/mark-all-read', authorize(...ALL), async (req, res) => {
  await Notification.updateMany({ ...mine(req), read: false }, { $set: { read: true, readAt: new Date() } });
  res.json({ message: 'All notifications marked as read' });
});

// PATCH /api/notifications/read-by-path { path } — opening a record reads every bell entry that points to it
// (the trip, request or quote itself, at any tab), so the bell count drops without clicking each entry.
const recordKey = (p) => {
  const clean = String(p || '').split(/[?#]/)[0].replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  return parts.length ? `/${parts.slice(0, 2).join('/')}` : '';
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.patch('/read-by-path', authorize(...ALL), async (req, res) => {
  const key = recordKey(req.body && req.body.path);
  // Overview and other one-word pages are lists, not records: leave their entries alone
  if (!key || key.split('/').filter(Boolean).length < 2) return res.json({ updated: 0 });
  const r = await Notification.updateMany(
    { ...mine(req), read: false, link: { $regex: `^${esc(key)}(?:[/?#]|$)`, $options: 'i' } },
    { $set: { read: true, readAt: new Date() } }
  );
  res.json({ updated: r.modifiedCount || r.nModified || 0 });
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', authorize(...ALL), async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ message: 'Notification not found' });
  const notification = await Notification.findOneAndUpdate({ _id: req.params.id, ...mine(req) }, { read: true, readAt: new Date() }, { new: true });
  if (!notification) return res.status(404).json({ message: 'Notification not found' });
  res.json({ id: String(notification._id), read: true });
});

// DELETE /api/notifications/:id
router.delete('/:id', authorize(...ALL), async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ message: 'Notification not found' });
  const notification = await Notification.findOneAndDelete({ _id: req.params.id, ...mine(req) });
  if (!notification) return res.status(404).json({ message: 'Notification not found' });
  res.json({ message: 'Notification deleted' });
});

module.exports = router;
