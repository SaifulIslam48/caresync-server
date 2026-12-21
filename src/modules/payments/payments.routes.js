import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import SSLCommerzPayment from 'sslcommerz-lts';
import PDFDocument from 'pdfkit';
import { Appointment, Payment, Slot, DoctorProfile } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, idParam } from '../../utils.js';

const r = Router();
r.param('id', idParam);

const gateway = () =>
  new SSLCommerzPayment(process.env.SSLCZ_STORE_ID, process.env.SSLCZ_STORE_PASSWORD, process.env.SSLCZ_IS_LIVE === 'true');
const CLIENT = () => (process.env.CLIENT_URL || 'http://localhost:3000').split(',')[0].trim();

r.post('/init', auth, role('user'), wrap(async (req, res) => {
  const a = await Appointment.findOne({ _id: req.body.appointmentId, patient: req.user._id });
  if (!a) throw new ApiError(404, 'Appointment not found');
  if (a.status !== 'Pending') throw new ApiError(409, 'This appointment is not waiting for payment');
  if (await Appointment.exists({ doctor: a.doctor, date: a.date, startTime: a.startTime, locked: true }))
    throw new ApiError(409, 'This time slot was just booked by someone else.', 'SLOT_TAKEN');
  if (!process.env.SSLCZ_STORE_ID || !process.env.SSLCZ_STORE_PASSWORD) throw new ApiError(500, 'Payment gateway is not configured');
  const serverUrl = (process.env.SERVER_URL || '').trim().replace(/\/+$/, '');
  if (!serverUrl) throw new ApiError(500, 'SERVER_URL is not configured');

  await Payment.updateMany({ appointment: a._id, status: 'Unpaid' }, { status: 'Cancelled' });
  const tranId = `CS${Date.now()}${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  await Payment.create({ appointment: a._id, patient: req.user._id, doctor: a.doctor, amount: a.fee, tranId });

  const S = serverUrl;
  const result = await gateway().init({
    total_amount: a.fee, currency: 'BDT', tran_id: tranId,
    success_url: `${S}/api/payments/success/${tranId}`,
    fail_url: `${S}/api/payments/fail/${tranId}`,
    cancel_url: `${S}/api/payments/cancel/${tranId}`,
    ipn_url: `${S}/api/payments/ipn`,
    shipping_method: 'NO', product_name: `Consultation with ${a.doctorName}`, product_category: 'Healthcare', product_profile: 'general',
    cus_name: req.user.name, cus_email: req.user.email, cus_add1: 'Bangladesh', cus_city: 'Dhaka', cus_postcode: '1000',
    cus_country: 'Bangladesh', cus_phone: req.user.phone || '01700000000',
  });
  if (!result?.GatewayPageURL) throw new ApiError(502, 'Could not start the payment. Please try again.');
  res.json({ url: result.GatewayPageURL, tranId });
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
    await a.save();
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

async function verifyAndConfirm(p, valId) {
  const v = await gateway().validate({ val_id: valId });
  const valid = v && ['VALID', 'VALIDATED'].includes(v.status) && v.tran_id === p.tranId && Math.abs(parseFloat(v.amount) - p.amount) < 0.01;
  if (!valid) { p.status = 'Failed'; p.note = 'Gateway validation failed'; await p.save(); return 'invalid'; }
  return confirmPayment(p, v);
}

r.all('/success/:tranId', wrap(async (req, res) => {
  const p = await Payment.findOne({ tranId: req.params.tranId });
  if (!p) return res.redirect(`${CLIENT()}/payment/fail?reason=not_found`);
  try {
    const outcome = p.status === 'Paid' ? 'ok' : await verifyAndConfirm(p, req.body?.val_id || req.query.val_id);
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

r.post('/ipn', wrap(async (req, res) => {
  const p = await Payment.findOne({ tranId: req.body?.tran_id });
  if (p && p.status === 'Unpaid' && req.body.val_id) await verifyAndConfirm(p, req.body.val_id).catch((e) => console.error('IPN:', e.message));
  res.sendStatus(200);
}));

r.get('/mine', auth, role('user'), wrap(async (req, res) => {
  const data = await Payment.find({ patient: req.user._id }).populate('appointment', 'doctorName department date startTime mode').sort({ createdAt: -1 }).lean();
  res.json({ data });
}));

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
