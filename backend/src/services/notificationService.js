const Notification = require('../models/Notification');
const logger = require('../middleware/logger');

/**
 * Create a notification for a user
 */
const createNotification = async ({
  userId,
  userEmail,
  type,
  title,
  message,
  entityId = '',
  entityType = '',
  link = '',
  priority = 'medium',
}) => {
  try {
    const notification = await Notification.create({
      userId,
      userEmail,
      type,
      title,
      message,
      entityId,
      entityType,
      link,
      priority,
      read: false,
    });
    return notification;
  } catch (error) {
    logger.error(`Failed to create notification: ${error.message}`);
    return null;
  }
};

/**
 * Notify all admins and super_admins about an event
 */
const notifyAdmins = async (User, type, title, message, options = {}) => {
  try {
    const admins = await User.find({ role: { $in: ['super_admin', 'admin'] }, isActive: true }).lean();
    const notifications = admins.map((admin) =>
      createNotification({
        userId: admin._id,
        userEmail: admin.email,
        type,
        title,
        message,
        ...options,
      })
    );
    await Promise.allSettled(notifications);
  } catch (error) {
    logger.error(`Failed to notify admins: ${error.message}`);
  }
};

/**
 * Notify operations team
 */
const notifyOperations = async (User, type, title, message, options = {}) => {
  try {
    const ops = await User.find({ role: { $in: ['super_admin', 'admin', 'operations'] }, isActive: true }).lean();
    const notifications = ops.map((user) =>
      createNotification({
        userId: user._id,
        userEmail: user.email,
        type,
        title,
        message,
        ...options,
      })
    );
    await Promise.allSettled(notifications);
  } catch (error) {
    logger.error(`Failed to notify operations: ${error.message}`);
  }
};

/**
 * Get notifications for a user
 */
const getUserNotifications = async (userId, { page = 1, limit = 20, unreadOnly = false } = {}) => {
  const filter = { userId };
  if (unreadOnly) filter.read = false;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId, read: false }),
  ]);

  return { notifications, total, unreadCount, page, totalPages: Math.ceil(total / limit) };
};

/**
 * Mark a notification as read
 */
const markAsRead = async (notificationId, userId) => {
  return Notification.findOneAndUpdate(
    { _id: notificationId, userId },
    { read: true },
    { new: true }
  );
};

/**
 * Mark all notifications as read for a user
 */
const markAllAsRead = async (userId) => {
  return Notification.updateMany({ userId, read: false }, { read: true });
};

/**
 * Delete a notification
 */
const deleteNotification = async (notificationId, userId) => {
  return Notification.findOneAndDelete({ _id: notificationId, userId });
};

/* ───────────── Bell events (build pack §10) ───────────── */

const STAFF_SEL = '_id email name role isActive absences notifyEmail';

/**
 * Who on the desk hears about a Curator's work: the owner, plus the stand-in while the owner is away.
 * A Curator nobody owns yet goes to every Super admin and account manager, so nothing is missed.
 */
async function deskFor(curatorEmail) {
  const User = require('../models/User');
  const { isAway } = require('./scopeService');
  const e = String(curatorEmail || '').toLowerCase();
  const curator = e ? await User.findOne({ role: 'agent', email: e }).select('ownerStaffId standinStaffId').lean() : null;
  if (curator && curator.ownerStaffId) {
    const ids = [curator.ownerStaffId, curator.standinStaffId].filter(Boolean);
    const people = await User.find({ _id: { $in: ids }, isActive: { $ne: false } }).select(STAFF_SEL).lean();
    const owner = people.find((p) => String(p._id) === String(curator.ownerStaffId));
    const standin = people.find((p) => String(p._id) === String(curator.standinStaffId));
    const out = [];
    if (owner) out.push(owner);
    if (standin && (!owner || isAway(owner))) out.push(standin);
    if (out.length) return out;
  }
  if (curator) return User.find({ role: { $in: ['super_admin', 'admin'] }, isActive: { $ne: false } }).select(STAFF_SEL).lean();
  return dutyDesk();
}

/** Direct clients: the duty rota (Settings), or every account manager when the rota is empty. */
async function dutyDesk() {
  const User = require('../models/User');
  const { getSettings } = require('./settingsService');
  const s = await getSettings().catch(() => ({}));
  const rota = Array.isArray(s.directDutyRota) ? s.directDutyRota : [];
  const q = rota.length ? { _id: { $in: rota } } : { role: { $in: ['admin', 'super_admin'] } };
  return User.find({ ...q, isActive: { $ne: false } }).select(STAFF_SEL).lean();
}

async function usersByRole(roles) {
  const User = require('../models/User');
  return User.find({ role: { $in: roles }, isActive: { $ne: false } }).select(STAFF_SEL).lean();
}

async function curatorUser(email) {
  const User = require('../models/User');
  const e = String(email || '').toLowerCase();
  return e ? User.findOne({ role: 'agent', email: e }).select(STAFF_SEL).lean() : null;
}

/**
 * One bell entry per person (de-duplicated). `email: true` also sends a copy to people who keep email copies on.
 * `dedupe: true` skips a person who already has an unread entry for the same event and record
 * (for messages: one bell line per conversation until it is read).
 */
async function notify(people, { event, ref = '', title, text, link = '', priority = 'medium', email = false, dedupe = false }) {
  try {
    const seen = new Set();
    const list = (Array.isArray(people) ? people : [people]).filter((p) => {
      const k = p && String(p._id || p.email);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    await Promise.allSettled(
      list.map(async (p) => {
        if (dedupe && (await Notification.exists({ userId: p._id, event, ref, read: false }))) return;
        const n = await Notification.create({
          userId: p._id,
          userEmail: String(p.email || '').toLowerCase(),
          type: priority === 'urgent' || priority === 'high' ? 'warning' : 'info',
          title: String(title || '').slice(0, 200),
          message: String(text || title || '').slice(0, 1000),
          link,
          event,
          ref,
          entityId: ref,
          priority,
          read: false
        });
        // Curators also get it on their phone (OrbAero Curator app); data.path opens the right screen
        if (!p.role || p.role === 'agent') {
          require('./pushService').sendToUser(p._id, { title, body: text || title, path: link, ref }).catch(() => {});
        }
        if (email && p.email && p.notifyEmail !== false) {
          const { sendEmail } = require('./emailService');
          const base = process.env.FRONTEND_URL || process.env.APP_URL || '';
          const url = link && base ? `${base.replace(/\/$/, '')}${link}` : '';
          const sent = await sendEmail({
            to: p.email,
            subject: title,
            html: `<p>${String(text || title).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))}</p>${url ? `<p><a href="${url}">Open in OrbAero</a></p>` : ''}`,
            text: `${text || title}${url ? `\n\n${url}` : ''}`
          }).catch(() => null);
          if (sent && sent.success) await Notification.updateOne({ _id: n._id }, { $set: { emailedAt: new Date() } });
        }
      })
    );
  } catch (error) {
    logger.error(`Failed to notify: ${error.message}`);
  }
}

/**
 * One item, one state (P2-15): when the thing a bell entry is about has been handled anywhere (thread answered,
 * agreement signed, recheck done, trip cancelled), every unread entry about it is marked read, for everyone.
 * token: the trip code (FE6460) or any reference containing it; events: which entries; titleLike: optional filter.
 */
async function resolveNotifications(token, { events = [], titleLike = null } = {}) {
  const t = String(token || '').toUpperCase().match(/[A-Z]{2}\d{3,6}/);
  if (!t || !events.length) return 0;
  const esc = t[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const q = {
    read: false,
    event: { $in: events },
    $or: [{ ref: { $regex: esc, $options: 'i' } }, { entityId: { $regex: esc, $options: 'i' } }, { title: { $regex: esc, $options: 'i' } }]
  };
  if (titleLike) q.title = { $regex: titleLike, $options: 'i' };
  try {
    const r = await Notification.updateMany(q, { $set: { read: true, readAt: new Date() } });
    return r.modifiedCount || r.nModified || 0;
  } catch {
    return 0;
  }
}

module.exports = {
  createNotification,
  notifyAdmins,
  notifyOperations,
  getUserNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  notify,
  deskFor,
  dutyDesk,
  usersByRole,
  curatorUser,
  resolveNotifications,
};
