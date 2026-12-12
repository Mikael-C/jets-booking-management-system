require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/database');
const logger = require('./middleware/logger');

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDB();
    logger.info('✅ MongoDB connected successfully');

    // Auto-seed initial data if database is empty or FORCE_SEED=true
    try {
      const User = require('./models/User');
      const Client = require('./models/Client');
      const Booking = require('./models/Booking');
      const userCount = await User.countDocuments();
      const clientCount = await Client.countDocuments();
      const bookingCount = await Booking.countDocuments();
      if (userCount === 0 || clientCount === 0 || process.env.FORCE_SEED === 'true') {
        logger.info('🌱 Empty database detected on startup — automatically seeding initial data...');
        const { seedDatabase } = require('./scripts/seed');
        await seedDatabase(process.env.FORCE_SEED === 'true');
        logger.info('✅ Auto-seed completed successfully!');
      } else {
        logger.info(`ℹ️  Database contains ${userCount} existing users, ${clientCount} clients, ${bookingCount} bookings — skipping seed.`);
      }

      // Synchronize chronological REQ-FE###, QUO-FE###, TRI-FE### IDs
      const { migrateLegacyIdentifiers } = require('./services/migrateIdentifiers');
      await migrateLegacyIdentifiers();
      // Token price is €10 (R-069): replace old defaults and $ bundles where they were never changed
      try {
        const CuratorTierConfig = require('./models/CuratorTierConfig');
        await CuratorTierConfig.updateMany(
          { 'tokenRules.pricePerToken': 15 },
          { $set: { 'tokenRules.pricePerToken': 10 } }
        );
        await CuratorTierConfig.updateMany(
          { 'tokenRules.bundles': { $in: ['15 · $200 / 25 · $310 / 50 · $560', '15 · $135 / 25 · $210 / 50 · $375'] } },
          { $set: { 'tokenRules.bundles': '15 · €135 / 25 · €210 / 50 · €375' } }
        );
      } catch (e) {
        logger.warn(`Token price update skipped: ${e.message}`);
      }
      try {
        const Aircraft = require('./models/Aircraft');
        const { syncFleetFixes } = require('./seed/fleetData');
        await syncFleetFixes(Aircraft);
      } catch (e) {
        logger.warn(`Fleet sync skipped: ${e.message}`);
      }
    } catch (seedErr) {
      logger.warn('Auto-seed check notice: ' + seedErr.message);
    }

    // Passengers per leg: reminders at 72 h and 24 h before a leg with missing details (hourly)
    try {
      require('./services/passengerReminders').startPassengerReminders();
    } catch (e) {
      logger.warn(`Passenger reminders not started: ${e.message}`);
    }

    const server = app.listen(PORT, '0.0.0.0', () => {
      logger.info(`🚀 OrbAero Backend running on port ${PORT} [${process.env.NODE_ENV || 'development'}]`);
      logger.info(`🔗 Health: http://localhost:${PORT}/health`);
      logger.info(`📡 API Base: http://localhost:${PORT}/api`);
      if (process.env.AVINODE_MOCK_MODE === 'true' || !process.env.AVINODE_API_KEY) {
        logger.warn('⚠️  Avinode running in MOCK mode — set AVINODE_API_KEY and AVINODE_MOCK_MODE=false for live data');
      }
    });

    // Graceful shutdown
    const shutdown = async (signal) => {
      logger.info(`${signal} received — gracefully shutting down...`);
      server.close(() => {
        logger.info('HTTP server closed');
        const mongoose = require('mongoose');
        mongoose.connection.close(false, () => {
          logger.info('MongoDB connection closed');
          process.exit(0);
        });
      });

      // Force shutdown after 10s
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    });

    process.on('uncaughtException', (err) => {
      logger.error('Uncaught Exception:', err);
      process.exit(1);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
