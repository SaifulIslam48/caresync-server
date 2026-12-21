import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { connectDB } from './config/db.js';
import { errorHandler, notFound } from './middleware/error.js';
import authRoutes from './modules/auth/auth.routes.js';
import doctorRoutes from './modules/doctors/doctors.routes.js';
import slotRoutes from './modules/slots/slots.routes.js';
import appointmentRoutes from './modules/appointments/appointments.routes.js';
import paymentRoutes, { stripeWebhook } from './modules/payments/payments.routes.js';
import aiRoutes from './modules/ai/ai.routes.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import miscRoutes from './modules/misc/misc.routes.js';

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const origins = (process.env.CLIENT_URL || 'http://localhost:3000').split(',').map((s) => s.trim());
app.use(cors({ origin: (origin, cb) => cb(null, !origin || origins.includes(origin)), credentials: true }));

app.get('/', (req, res) => res.json({ name: 'CareSync API', status: 'ok' }));

app.use(async (req, res, next) => {
  try { await connectDB(); next(); } catch (e) { next(e); }
});

// Stripe webhook needs the raw body to verify its signature, so register it before express.json().
app.post('/api/payments/webhook/stripe', express.raw({ type: 'application/json' }), (req, res, next) => { stripeWebhook(req, res).catch(next); });

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
app.use('/api/auth', authRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/slots', slotRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', miscRoutes);

app.use(notFound);
app.use(errorHandler);
export default app;
