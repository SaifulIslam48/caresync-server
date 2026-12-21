import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import PDFDocument from 'pdfkit';
import { Appointment, Payment, Slot, DoctorProfile } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, idParam } from '../../utils.js';

const r = Router();
r.param('id', idParam);

const stripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(500, 'Payment gateway is not configured');
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};
const CLIENT = () => (process.env.CLIENT_URL || 'http://localhost:3000').split(',')[0].trim();

// Step 1: patient starts payment for a PENDING appointment. Returns the Stripe Checkout URL.
r.post('/init', auth, role('user'), wrap(async (req, res) => {
  const a = await Appointment.findOne({ _id: req.body.appointmentId, patient: req.user._id });
  if (!a) throw new ApiError(404, 'Appointment not found');
  if (a.status !== 'Pending') throw new ApiError(409, 'This appointment is not waiting for payment');
  if (await Appointment.exists({ doctor: a.doctor, date: a.date, startTime: a.startTime, locked: true }))
    throw new ApiError(409, 'This time slot was just booked by someone else.', 'SLOT_TAKEN');
  if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(500, 'Payment gateway is not configured');
  const serverUrl = (process.env.SERVER_URL || '').trim().replace(/\/+$/, '');
  if (!serverUrl) throw new ApiError(500, 'SERVER_URL is not configured');

  await Payment.updateMany({ appointment: a._id, status: 'Unpaid' }, { status: 'Cancelled' });
  const tranId = `CS${Date.now()}${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  await Payment.create({ appointment: a._id, patient: req.user._id, doctor: a.doctor, amount: a.fee, tranId });

  let session;
  try {
    session = await stripe().checkout.sessions.create({
      mode: 'payment',
      success_url: `${serverUrl}/api/payments/success/${tranId}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${serverUrl}/api/payments/cancel/${tranId}`,
      client_reference_id: tranId,
      metadata: { tranId, appointmentId: String(a._id) },
      customer_email: req.user.email,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'bdt',
          unit_amount: Math.round(a.fee * 100),
          product_data: { name: `Consultation with ${a.doctorName}`, description: `${a.date} at ${a.startTime} (${a.mode})` },
        },
      }],
    });
  } catch (e) {
    console.error('Stripe checkout session failed:', e.message);
    throw new ApiError(502, 'Could not start the payment. Please try again.');
  }
  if (!session?.url) {
    console.error('Stripe checkout session failed: no URL returned');
    throw new ApiError(502, 'Could not start the payment. Please try again.');
  }
  res.json({ url: session.url, tranId });
}));

async function confirmPayment(p, gw) {
  if (p.status === 'Paid') return 'ok';
  const a = await Appointment.findById(p.appointment);
  if (!a || a.status !== 'Pending') {
    p.status = 'Failed'; p.note = 'Appointment was no longer pending'; await p.save();
    return 'not_pending';
  }
  try {
    a.status = 'Confirmed'; a.locked = true;
    await a.save(); // unique partial index rejects a second confirmed booking for the same slot
  } catch (e) {
    if (e.code !== 11000) throw e;
    a.status = 'Cancelled'; a.locked = false; await a.save();
    p.status = 'Failed'; p.note = 'Slot was confirmed for another patient first. Refund this payment.'; await p.save();
    return 'slot_taken';
  }
  await Slot.updateOne({ _id: a.slot }, { isBooked: true });
  Object.assign(p, { status: 'Paid', paidAt: new Date(), valId: gw?.val_id, bankTranId: gw?.bank_tran_id, cardType: gw?.card_type });
  await p.save();
  return 'ok';
}

// Server-side verification: re-retrieve the Checkout Session from Stripe and
// check it is paid, belongs to this transaction, and matches the amount.
async function verifyStripeSession(p, sessionId) {
  if (!sessionId) return 'invalid';
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  const valid = session && ['paid', 'no_payment_required'].includes(session.payment_status)
    && (session.client_reference_id === p.tranId || session.metadata?.tranId === p.tranId)
    && Math.abs((session.amount_total || 0) / 100 - p.amount) < 0.01;
  if (!valid) { p.status = 'Failed'; p.note = 'Stripe verification failed'; await p.save(); return 'invalid'; }
  return confirmPayment(p, { val_id: session.payment_intent, bank_tran_id: session.payment_intent });
}

// Step 2: Stripe sends the patient's browser back here. We verify server-side
// (never trust the redirect alone), then redirect to the Next.js client.
r.all('/success/:tranId', wrap(async (req, res) => {
  const p = await Payment.findOne({ tranId: req.params.tranId });
  if (!p) return res.redirect(`${CLIENT()}/payment/fail?reason=not_found`);
  try {
    const outcome = p.status === 'Paid' ? 'ok' : await verifyStripeSession(p, req.query.session_id || req.body?.session_id);
    res.redirect(outcome === 'ok' ? `${CLIENT()}/payment/success?tranId=${p.tranId}` : `${CLIENT()}/payment/fail?reason=${outcome}`);
  } catch (e) {
    console.error('Payment success handler:', e.message);
    res.redirect(`${CLIENT()}/payment/fail?reason=error`);
  }
}));

r.all('/fail/:tranId', wrap(async (req, res) => {
  await Payment.updateOne({ tranId: req.params.tranId, status: 'Unpaid' }, { status: 'Failed', note: 'Payment failed at the gateway' });
  res.redirect(`${CLIENT()}/payment/fail?reason=failed`);
}));

r.all('/cancel/:tranId', wrap(async (req, res) => {
  await Payment.updateOne({ tranId: req.params.tranId, status: 'Unpaid' }, { status: 'Cancelled', note: 'Cancelled by the patient' });
  res.redirect(`${CLIENT()}/payment/cancel`);
}));

// Stripe webhook (backup confirmation path). The raw body is registered in
// app.js before express.json() so signature verification can use it.
export async function stripeWebhook(req, res) {
  let event;
  try {
    event = stripe().webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return res.status(400).json({ message: 'Webhook signature verification failed.' });
  }
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const tranId = session.client_reference_id || session.metadata?.tranId;
    const p = tranId ? await Payment.findOne({ tranId }) : null;
    if (p && p.status !== 'Paid') {
      await verifyStripeSession(p, session.id).catch((e) => console.error('Stripe webhook verify:', e.message));
    }
  }
  return res.json({ received: true });
}

// Payment History
r.get('/mine', auth, role('user'), wrap(async (req, res) => {
  const data = await Payment.find({ patient: req.user._id }).populate('appointment', 'doctorName department date startTime mode').sort({ createdAt: -1 }).lean();
  res.json({ data });
}));

// Downloadable PDF receipt: appointment details, doctor registration number, fee breakdown, payment confirmation
r.get('/:id/receipt', auth, wrap(async (req, res) => {
  const p = await Payment.findById(req.params.id).populate('appointment').populate('patient', 'name email');
  if (!p) throw new ApiError(404, 'Payment not found');
  const uid = String(req.user._id);
  if (req.user.role !== 'admin' && String(p.patient._id) !== uid && String(p.doctor) !== uid)
    throw new ApiError(403, 'You do not have permission to view this receipt');
  if (p.status !== 'Paid') throw new ApiError(409, 'A receipt is only available for paid appointments');
  const doc = await DoctorProfile.findOne({ user: p.doctor }).lean();
  const a = p.appointment;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="CareSync-receipt-${p.tranId}.pdf"`);
  const pdf = new PDFDocument({ margin: 50 });
  pdf.pipe(res);
  pdf.fontSize(24).fillColor('#1F6B4F').text('CareSync', { align: 'left' });
  pdf.fontSize(10).fillColor('#555').text('Consultation Invoice and Payment Receipt').moveDown(1.5);
  const line = (k, v) => pdf.fontSize(11).fillColor('#222').text(`${k}: `, { continued: true }).fillColor('#000').text(String(v ?? '-'));
  line('Invoice no', p.tranId);
  line('Date paid', p.paidAt?.toISOString().slice(0, 10));
  pdf.moveDown().fontSize(13).fillColor('#1F6B4F').text('Patient').fontSize(11);
  line('Name', p.patient.name); line('Email', p.patient.email);
  pdf.moveDown().fontSize(13).fillColor('#1F6B4F').text('Appointment').fontSize(11);
  line('Doctor', a.doctorName); line('Registration no', doc?.registrationNo); line('Department', a.department);
  line('Date and time', `${a.date} at ${a.startTime}`); line('Mode', a.mode);
  pdf.moveDown().fontSize(13).fillColor('#1F6B4F').text('Fee breakdown').fontSize(11);
  line('Consultation fee', `${a.fee} BDT`); line('Platform fee', '0 BDT'); line('Total paid', `${p.amount} BDT`);
  pdf.moveDown().fontSize(13).fillColor('#1F6B4F').text('Payment confirmation').fontSize(11);
  line('Status', 'Paid'); line('Gateway', p.gateway); line('Bank transaction id', p.bankTranId); line('Card type', p.cardType);
  pdf.moveDown(2).fontSize(9).fillColor('#777').text('This receipt does not replace professional medical advice. Emergency helpline: 999.');
  pdf.end();
}));

export default r;
