const express = require('express');
const router = express.Router();
const Joi = require('joi');
const User = require('../models/User');
const jwtConfig = require('../config/jwt');
const { authenticate } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { authLimiter } = require('../middleware/rateLimiter');
const { logAuthEvent } = require('../services/auditService');

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().min(6).required(),
});

const refreshSchema = Joi.object({
  refreshToken: Joi.string().required(),
});

// POST /api/auth/login
router.post('/login', authLimiter, validate(loginSchema), async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash +refreshTokens');
  if (!user) {
    return res.status(401).json({ success: false, message: 'Invalid email or password' });
  }

  if (!user.isActive) {
    return res.status(403).json({ success: false, message: 'Account is deactivated. Please contact admin.' });
  }

  const isMatch = await user.comparePassword(password);
  if (!isMatch) {
    return res.status(401).json({ success: false, message: 'Invalid email or password' });
  }

  const payload = { id: user._id, email: user.email, role: user.role };
  const accessToken = jwtConfig.signAccessToken(payload);
  const refreshToken = jwtConfig.signRefreshToken(payload);

  // Store refresh token (keep only last 5)
  user.refreshTokens = [...(user.refreshTokens || []).slice(-4), refreshToken];
  user.lastLogin = new Date();
  await user.save();

  await logAuthEvent(user, 'user_login', req);

  res.json({
    success: true,
    data: {
      accessToken,
      refreshToken,
      user: user.toSafeObject(),
    },
  });
});

// POST /api/auth/refresh
router.post('/refresh', validate(refreshSchema), async (req, res) => {
  const { refreshToken } = req.body;

  let decoded;
  try {
    decoded = jwtConfig.verifyRefreshToken(refreshToken);
  } catch {
    return res.status(401).json({ success: false, message: 'Invalid or expired refresh token' });
  }

  const user = await User.findById(decoded.id).select('+refreshTokens');
  if (!user || !user.refreshTokens.includes(refreshToken)) {
    return res.status(401).json({ success: false, message: 'Refresh token revoked' });
  }

  if (!user.isActive) {
    return res.status(403).json({ success: false, message: 'Account is deactivated' });
  }

  const payload = { id: user._id, email: user.email, role: user.role };
  const newAccessToken = jwtConfig.signAccessToken(payload);
  const newRefreshToken = jwtConfig.signRefreshToken(payload);

  // Add the new refresh token. The one just used stays valid until it drops out of the last 5, so two tabs
  // renewing at the same moment do not sign each other out.
  user.refreshTokens = (user.refreshTokens || []).slice(-4).concat(newRefreshToken);
  await user.save();

  res.json({
    success: true,
    data: { accessToken: newAccessToken, refreshToken: newRefreshToken },
  });
});

// POST /api/auth/logout
router.post('/logout', authenticate, async (req, res) => {
  const { refreshToken } = req.body;
  const user = await User.findById(req.userId).select('+refreshTokens');
  if (user && refreshToken) {
    user.refreshTokens = (user.refreshTokens || []).filter((t) => t !== refreshToken);
    await user.save();
  }
  await logAuthEvent(req.user, 'user_logout', req);
  res.json({ success: true, message: 'Logged out successfully' });
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  res.json({ success: true, data: user.toSafeObject() });
});

// PUT /api/auth/me — update own profile
router.put('/me', authenticate, async (req, res) => {
  const allowedFields = ['name', 'phone', 'avatar', 'title', 'company', 'location', 'bio', 'notificationPreferences'];
  const updates = {};
  allowedFields.forEach((f) => {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  });

  const user = await User.findByIdAndUpdate(req.userId, updates, { new: true, runValidators: true });
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  res.json({ success: true, message: 'Profile updated successfully', data: user.toSafeObject() });
});

// PUT /api/auth/change-password
router.put('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || newPassword.length < 8) {
    return res.status(400).json({ success: false, message: 'Invalid password data. New password must be at least 8 characters.' });
  }

  const user = await User.findById(req.userId).select('+passwordHash');
  const isMatch = await user.comparePassword(currentPassword);
  if (!isMatch) {
    return res.status(401).json({ success: false, message: 'Current password is incorrect' });
  }

  // Other sessions end; this one continues with fresh tokens
  const payload = { id: user._id, email: user.email, role: user.role };
  const accessToken = jwtConfig.signAccessToken(payload);
  const refreshToken = jwtConfig.signRefreshToken(payload);
  user.passwordHash = await User.hashPassword(newPassword);
  user.mustChangePassword = false;
  user.refreshTokens = [refreshToken];
  await user.save();

  await logAuthEvent(user, 'password_changed', req);

  res.json({ success: true, message: 'Password changed successfully.', data: { accessToken, refreshToken } });
});

/* ─────────────── Forgot password (OrbAero Curator app and portal) ───────────────
 *   POST /api/auth/forgot-password   { email }            emails a one-time link (valid 60 minutes)
 *   GET  /api/auth/reset/:token                            the small reset page the email link opens
 *   POST /api/auth/reset/:token      form { password }     sets the new password (page form)
 *   POST /api/auth/reset-password    { token, password }  the same as JSON (for a web page)
 * The answer is the same whether or not the address has an account. A reset ends every signed-in session.
 */
const crypto = require('crypto');
const RESET_MINUTES = 60;
const resetHits = new Map();
const tooManyResets = (key) => {
  const now = Date.now();
  const list = (resetHits.get(key) || []).filter((t) => now - t < 60 * 60 * 1000);
  list.push(now);
  resetHits.set(key, list);
  if (resetHits.size > 5000) resetHits.clear();
  return list.length > 5;
};
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const apiBaseOf = (req) => String(process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '').replace(/\/api$/, '');
const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

router.post('/forgot-password', async (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const done = () => res.json({ success: true, message: 'If this address has an account, a reset link is on its way. It works for 60 minutes.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: 'Enter your email address.' });
  if (tooManyResets(`ip:${req.ip}`) || tooManyResets(`e:${email}`)) return res.status(429).json({ success: false, message: 'Too many tries. Wait a little and try again.' });
  const user = await User.findOne({ email });
  if (!user || !user.isActive) return done();
  const token = crypto.randomBytes(32).toString('base64url');
  user.passwordReset = { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60 * 1000) };
  await user.save();
  const url = `${apiBaseOf(req)}/api/auth/reset/${token}`;
  const { sendEmail } = require('../services/emailService');
  await sendEmail({
    to: user.email,
    subject: 'Reset your OrbAero password',
    html: `<p>Hello ${escHtml(String(user.name || '').split(' ')[0] || '')},</p><p>Someone asked to reset the password of your OrbAero account. To choose a new one, open this link within ${RESET_MINUTES} minutes:</p><p><a href="${url}">Choose a new password</a></p><p>If this was not you, ignore this email: your password stays as it is.</p><p>OrbAero Desk</p>`,
    text: `Choose a new OrbAero password (link valid ${RESET_MINUTES} minutes): ${url}\n\nIf this was not you, ignore this email.`
  }).catch(() => null);
  await logAuthEvent(user, 'password_reset_requested', req).catch(() => {});
  done();
});

async function applyReset(token, password, req) {
  if (!token || String(token).length < 20) return { status: 400, message: 'This link is not valid.' };
  if (!password || String(password).length < 8) return { status: 400, message: 'Choose a password of at least 8 characters.' };
  const user = await User.findOne({ 'passwordReset.tokenHash': hashToken(token) }).select('+passwordHash +refreshTokens');
  if (!user || !user.passwordReset || !user.passwordReset.expiresAt || user.passwordReset.expiresAt.getTime() < Date.now()) {
    return { status: 410, message: 'This link has ended. Ask for a new one from the sign-in screen.' };
  }
  user.passwordHash = await User.hashPassword(String(password));
  user.mustChangePassword = false;
  user.refreshTokens = [];
  user.passwordReset = { tokenHash: '', expiresAt: null };
  await user.save();
  await logAuthEvent(user, 'password_reset', req).catch(() => {});
  return { status: 200 };
}

const resetPage = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OrbAero · New password</title>` +
  `<style>body{margin:0;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#F4F1EA;color:#1E2D44;display:flex;min-height:100vh;align-items:center;justify-content:center}` +
  `main{width:100%;max-width:380px;padding:28px}b{color:#B8935A;letter-spacing:.2em;font-size:12px}h1{font-size:22px;margin:8px 0 6px}p{color:#5B6578;line-height:1.5}` +
  `input{width:100%;box-sizing:border-box;padding:14px;border-radius:12px;border:1px solid #D9D3C7;font-size:16px;margin:6px 0 12px;background:#fff}` +
  `button{width:100%;padding:14px;border:0;border-radius:999px;background:#1E2D44;color:#F4F1EA;font-size:16px;font-weight:600}.err{color:#B3261E}</style></head>` +
  `<body><main><b>ORBAERO</b>${body}</main></body></html>`;

router.get('/reset/:token', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const t = escHtml(req.params.token);
  res.type('html').send(
    resetPage(
      `<h1>Choose a new password</h1><p>At least 8 characters. You will sign in again on every device.</p>` +
        `<form method="post" action="/api/auth/reset/${t}"><input type="password" name="password" autocomplete="new-password" minlength="8" required placeholder="New password">` +
        `<input type="password" name="confirm" autocomplete="new-password" minlength="8" required placeholder="Repeat it"><button type="submit">Save password</button></form>`
    )
  );
});

router.post('/reset/:token', express.urlencoded({ extended: false }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { password, confirm } = req.body || {};
  if (password !== confirm) return res.status(400).type('html').send(resetPage(`<h1>Passwords differ</h1><p class="err">The two passwords are not the same.</p><p><a href="/api/auth/reset/${escHtml(req.params.token)}">Try again</a></p>`));
  const out = await applyReset(req.params.token, password, req);
  if (out.status !== 200) return res.status(out.status).type('html').send(resetPage(`<h1>Password not changed</h1><p class="err">${escHtml(out.message)}</p>`));
  res.type('html').send(resetPage('<h1>Password saved</h1><p>Go back to the OrbAero app and sign in with your new password.</p>'));
});

router.post('/reset-password', async (req, res) => {
  const out = await applyReset(req.body && req.body.token, req.body && req.body.password, req);
  if (out.status !== 200) return res.status(out.status).json({ success: false, message: out.message });
  res.json({ success: true, message: 'Password saved. Sign in with your new password.' });
});

// GET /api/auth/users (admin only)
router.get('/users', authenticate, async (req, res) => {
  if (!['super_admin', 'admin'].includes(req.userRole)) {
    return res.status(403).json({ success: false, message: 'Insufficient permissions' });
  }
  const users = await User.find().select('-passwordHash -refreshTokens').sort({ createdAt: -1 });
  res.json({ success: true, data: users, total: users.length });
});

// POST /api/auth/users (super_admin only)
router.post('/users', authenticate, async (req, res) => {
  if (req.userRole !== 'super_admin') {
    return res.status(403).json({ success: false, message: 'Only super admins can create users' });
  }

  const { name, email, password, role } = req.body;
  if (!name || !email || !password || !role) {
    return res.status(400).json({ success: false, message: 'name, email, password, and role are required' });
  }

  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) {
    return res.status(409).json({ success: false, message: 'Email already exists' });
  }

  const passwordHash = await User.hashPassword(password);
  const user = await User.create({ name, email: email.toLowerCase(), passwordHash, role });

  await logAuthEvent(req.user, 'user_created', req);

  res.status(201).json({ success: true, data: user.toSafeObject() });
});

// PATCH /api/auth/users/:id (super_admin only)
router.patch('/users/:id', authenticate, async (req, res) => {
  if (req.userRole !== 'super_admin') {
    return res.status(403).json({ success: false, message: 'Only super admins can modify users' });
  }

  const { name, role, isActive } = req.body;
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (role !== undefined) updates.role = role;
  if (isActive !== undefined) updates.isActive = isActive;

  const user = await User.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true });
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  res.json({ success: true, data: user.toSafeObject() });
});

module.exports = router;
