require('express-async-errors');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const path = require('path');

const { apiLimiter, authLimiter } = require('./middleware/rateLimiter');
const { errorHandler } = require('./middleware/errorHandler');
const { authenticate, optionalAuthenticate, authorize } = require('./middleware/auth');
const logger = require('./middleware/logger');

// Route imports
const authRoutes = require('./routes/auth');
const bookingRoutes = require('./routes/bookings');
const agentRequestRoutes = require('./routes/agentRequests');
const clientRoutes = require('./routes/clients');
const contactRoutes = require('./routes/contacts');
const operatorRoutes = require('./routes/operators');
const fleetRoutes = require('./routes/fleet');
const quoteRoutes = require('./routes/quotes');
const invoiceRoutes = require('./routes/invoices');
const flightBriefRoutes = require('./routes/flightBriefs');
const contractRoutes = require('./routes/contracts');
const paymentRoutes = require('./routes/payments');
const documentRoutes = require('./routes/documents');
const avinodeRoutes = require('./routes/avinode');
const airportRoutes = require('./routes/airports');
const airportRecordRoutes = require('./routes/airportRecords');
const jetImageRoutes = require('./routes/jetImages');
const dashboardRoutes = require('./routes/dashboard');
const accountPreferenceRoutes = require('./routes/accountPreferences');
const registryRoutes = require('./routes/registry');
const publicPayRoutes = require('./routes/publicPay');
const curatorPortalRoutes = require('./routes/curatorPortal');
const curatorInboxRoutes = require('./routes/curatorInbox');
const taxRuleRoutes = require('./routes/taxRules');
const settingsRoutes = require('./routes/settings');
const searchRoutes = require('./routes/search');
const curatorsRoutes = require('./routes/curators');
const badgesRoutes = require('./routes/badges');
const payoutsRoutes = require('./routes/payouts');
const clientLinksRoutes = require('./routes/clientLinks');
const publicTripRoutes = require('./routes/publicTrip');
const publicQuoteRoutes = require('./routes/publicQuote');
const publicScanRoutes = require('./routes/publicScan');
const publicRequestRoutes = require('./routes/publicRequest');
const signingRoutes = require('./routes/signing');
const notificationRoutes = require('./routes/notifications');
const auditLogRoutes = require('./routes/auditLog');
const sourcingRoutes = require('./routes/sourcing');
const userRoutes = require('./routes/users');
const tokenRoutes = require('./routes/tokens');
const messageRoutes = require('./routes/messages');
const flightWatchRoutes = require('./routes/flightWatch');
const libraryRoutes = require('./routes/library');
const messageAutomationRoutes = require('./routes/messageAutomations');
const curatorTierRoutes = require('./routes/curatorTiers');

const app = express();

// Render (and most hosts) sit behind a reverse proxy. Without this, req.ip is
// the proxy's address and every user shares a single rate-limit bucket.
app.set('trust proxy', 1);

// ─── Security & Core Middleware ───────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

const isOriginAllowed = (origin) => {
  if (!origin) return true; // Mobile apps, Postman, curl, server-to-server, health checks
  
  const frontendEnv = process.env.FRONTEND_URL;
  if (frontendEnv === '*' || !frontendEnv) return true;

  // Split multiple comma-separated URLs and clean trailing slashes
  const configured = frontendEnv
    .split(',')
    .map(u => u.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configured.includes(origin)) return true;

  // Always allow localhost & local development ports
  if (/^http:\/\/localhost(:\d+)?$/.test(origin)) return true;
  if (/^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)) return true;

  // Always allow all Vercel domains & preview deployments (*.vercel.app)
  if (/^https:\/\/([a-zA-Z0-9_-]+\.)?vercel\.app$/.test(origin)) return true;

  return false;
};

// Pages this API serves itself (password reset, document links) post back to their own host
const isSameHost = (req) => {
  const o = req.headers.origin;
  if (!o) return false;
  try {
    return new URL(o).host === req.headers.host;
  } catch {
    return false;
  }
};
app.use((req, res, next) => {
  if (isSameHost(req)) delete req.headers.origin;
  next();
});

app.use(cors({
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      logger.warn(`CORS blocked for origin: ${origin}`);
      callback(new Error(`CORS policy: origin ${origin} not allowed`));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  // Let browsers remember the preflight (OPTIONS) answer for a day instead of asking before every call.
  // Chrome caps this at 2 hours, Firefox at 24 hours.
  maxAge: 86400
}));

// ─── URL Normalization & Auto-API Prefix Middleware ───────────────────────────
// Handles cases where frontend calls //clients or /clients instead of /api/clients
app.use((req, res, next) => {
  if (req.url.startsWith('//')) {
    req.url = req.url.replace(/^\/+/, '/');
  }
  const nonApiPaths = ['/health', '/api/health', '/api-docs', '/', '/seed', '/api/seed'];
  if (!req.url.startsWith('/api/') && !nonApiPaths.includes(req.url.split('?')[0])) {
    req.url = `/api${req.url}`;
  }
  next();
});

app.use(require('./middleware/healthMonitor').slowRequestLogger);
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));

// ─── Global rate limiter ──────────────────────────────────────────────────────
// The login route applies authLimiter itself (routes/auth.js).
app.use('/api/', apiLimiter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get(['/health', '/api/health'], (req, res) => {
  res.json({
    status: 'ok',
    service: 'OrbAero Backend API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development'
  });
});

app.get('/', (req, res) => {
  res.json({
    service: 'OrbAero Private Aviation API',
    version: '1.0.0',
    docs: '/api-docs',
    health: '/health'
  });
});

// ─── Seed Trigger (disabled unless explicitly enabled) ────────────────────────
// Seeding wipes users and loads demo data, so it is off by default. To use it,
// set ENABLE_SEED_ENDPOINT=true and a strong SEED_SECRET on the server.
app.all(['/api/seed', '/seed'], async (req, res) => {
  const expectedSecret = process.env.SEED_SECRET;
  if (process.env.ENABLE_SEED_ENDPOINT !== 'true' || !expectedSecret) {
    return res.status(404).json({ success: false, message: 'Not found' });
  }
  const secret = req.query.secret || req.body?.secret || req.headers['x-seed-secret'];
  if (secret !== expectedSecret) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const { seedDatabase } = require('./scripts/seed');
  const result = await seedDatabase(req.query.force === 'true');
  res.json({
    success: true,
    message: 'Database seed operation executed successfully!',
    result,
  });
});

// ─── Public Routes (no auth required) ─────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/airports', airportRoutes);

// ─── Protected Routes ─────────────────────────────────────────────────────────
app.use('/api/bookings', authenticate, bookingRoutes);
app.use('/api/agent-requests', authenticate, agentRequestRoutes);
app.use('/api/clients', authenticate, clientRoutes);
app.use('/api/contacts', authenticate, contactRoutes);
app.use('/api/operators', authenticate, operatorRoutes);
app.use('/api/fleet', fleetRoutes); // GET fleet is public for frontend display
app.use('/api/quotes', authenticate, quoteRoutes);
app.use('/api/invoices', optionalAuthenticate, invoiceRoutes);
app.use('/api/flight-briefs', optionalAuthenticate, flightBriefRoutes);
app.use('/api/contracts', optionalAuthenticate, contractRoutes);
app.use('/api/payments', authenticate, paymentRoutes);
app.use('/api/documents', authenticate, documentRoutes);
app.use('/api/avinode', authenticate, avinodeRoutes);
app.use('/api/jet-images', authenticate, jetImageRoutes);
app.use('/api/dashboard', optionalAuthenticate, dashboardRoutes);
app.use('/api/account-preferences', authenticate, accountPreferenceRoutes);
// Desk knowledge per airport: FBOs, hours, customs, slots, restrictions, verification log
app.use('/api/airport-records', authenticate, airportRecordRoutes);
app.use('/api/registry', authenticate, registryRoutes);
// Public: the client's payment link (no login)
app.use('/api/pay', publicPayRoutes);
app.use('/api/sign', signingRoutes.publicRouter); // public: the link carries a private key
app.use('/api/agreements', authenticate, signingRoutes.deskRouter);
app.use('/api/tax-rules', authenticate, taxRuleRoutes);
// Settings: /public needs no login; the rest checks it per route
app.use('/api/settings', settingsRoutes);
// Search by reference core (build pack §4)
app.use('/api/search', authenticate, searchRoutes);
app.use('/api/curators', authenticate, curatorsRoutes);
app.use('/api/badges', authenticate, badgesRoutes);
app.use('/api/payouts', authenticate, payoutsRoutes);
app.use('/api/client-links', authenticate, clientLinksRoutes);
app.use('/api/public/trip', publicTripRoutes); // public: the link carries a long random token
app.use('/api/public/quote', publicQuoteRoutes); // public: the quote's signing key
app.use('/api/public/request', publicRequestRoutes); // public: the website request form (D-1a)
app.use('/api/public/scan', publicScanRoutes); // public: a Founding Curator's card code (renewed after every scan)
app.use('/api/public/c', publicScanRoutes); // the same card code under the OrbAero landing path /c/{code}
app.use('/api/public/doc', require('./routes/publicDocument')); // public: secure document link (long random token)
app.use('/api/public/verify', require('./routes/publicVerify')); // public: Curator card verify code
app.use('/api/curator', authenticate, curatorPortalRoutes);
app.use('/api/curator-inbox', authenticate, authorize('super_admin', 'admin', 'operations', 'finance'), curatorInboxRoutes);
app.use('/api/passport-scans', authenticate, authorize('super_admin', 'admin', 'operations'), require('./routes/passportScans'));
app.use('/api/notifications', authenticate, notificationRoutes);
app.use('/api/audit-log', authenticate, auditLogRoutes);
app.use('/api/sourcing', authenticate, sourcingRoutes);
app.use('/api/users', authenticate, userRoutes);
app.use('/api/tokens', authenticate, tokenRoutes);
app.use('/api/messages', optionalAuthenticate, messageAutomationRoutes);
app.use('/api/messages', authenticate, messageRoutes);
app.use('/api/messages-automations', optionalAuthenticate, messageAutomationRoutes);
app.use('/api/flight-watch', optionalAuthenticate, flightWatchRoutes);
app.use('/api/library', optionalAuthenticate, libraryRoutes);
app.use('/api/curator-tiers', optionalAuthenticate, curatorTierRoutes);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: `Route ${req.method} ${req.path} not found`
  });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use(errorHandler);

module.exports = app;
