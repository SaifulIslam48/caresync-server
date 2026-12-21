import { Router } from 'express';
import { Appointment, Payment, Slot, Review, DoctorProfile } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, idParam, slotStart } from '../../utils.js';

const r = Router();
r.param('id', idParam);
r.param('patientId', idParam);

r.post('/', auth, role('user'), wrap(async (req, res) => {
  const slot = await Slot.findById(req.body.slotId);
  if (!slot) throw new ApiError(404, 'Slot not found');
  const profile = await DoctorProfile.findOne({ user: slot.doctor, status: 'approved', badge: true, suspended: false }).select('_id');
  if (!profile) throw new ApiError(404, 'Doctor not found');
  if (slotStart(slot.date, slot.startTime) < new Date()) throw new ApiError(400, 'This slot has already passed');

  const taken = await Appointment.exists({ doctor: slot.doctor, date: slot.date, startTime: slot.startTime, locked: true });
  if (taken || slot.isBooked)
    throw new ApiError(409, 'This time slot is already booked. Please choose another slot.', 'SLOT_TAKEN');

  const again = await Appointment.findOne({ patient: req.user._id, slot: slot._id, status: 'Pending' });
  if (again) return res.json({ appointment: again, reused: true });

  const appointment = await Appointment.create({
    patient: req.user._id, doctor: slot.doctor, doctorName: slot.doctorName, department: slot.department, slot: slot._id,
    date: slot.date, startTime: slot.startTime, endTime: slot.endTime, fee: slot.fee, mode: slot.mode,
    symptoms: String(req.body.symptoms || '').slice(0, 1000),
  });
  res.status(201).json({ appointment });
}));

r.get('/mine', auth, role('user'), wrap(async (req, res) => {
  const filter = { patient: req.user._id, ...(req.query.status && { status: req.query.status }) };
  const appts = await Appointment.find(filter).sort({ date: -1, startTime: -1 }).lean();
  const pays = await Payment.find({ appointment: { $in: appts.map((a) => a._id) } }).sort({ createdAt: -1 }).lean();
  for (const a of appts) {
    const p = pays.find((x) => String(x.appointment) === String(a._id));
    a.payment = p ? { id: p._id, status: p.status, tranId: p.tranId } : null;
  }
  res.json({ data: appts });
}));

r.patch('/:id/cancel', auth, role('user'), wrap(async (req, res) => {
  const a = await Appointment.findOne({ _id: req.params.id, patient: req.user._id });
  if (!a) throw new ApiError(404, 'Appointment not found');
  if (a.status !== 'Pending') throw new ApiError(409, 'Only pending appointments can be cancelled');
  a.status = 'Cancelled';
  a.locked = false;
  await a.save();
  await Payment.updateMany({ appointment: a._id, status: 'Unpaid' }, { status: 'Cancelled' });
  res.json({ appointment: a });
}));

r.post('/:id/review', auth, role('user'), wrap(async (req, res) => {
  const a = await Appointment.findOne({ _id: req.params.id, patient: req.user._id });
  if (!a) throw new ApiError(404, 'Appointment not found');
  if (a.status !== 'Completed') throw new ApiError(409, 'You can review a consultation after it is completed');
  const rating = Number(req.body.rating);
  if (!(rating >= 1 && rating <= 5)) throw new ApiError(400, 'Rating must be between 1 and 5');
  if (await Review.exists({ appointment: a._id })) throw new ApiError(409, 'You already reviewed this consultation');
  const review = await Review.create({ appointment: a._id, doctor: a.doctor, patient: req.user._id, rating, comment: String(req.body.comment || '').slice(0, 500) });
  const [agg] = await Review.aggregate([{ $match: { doctor: a.doctor } }, { $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } }]);
  await DoctorProfile.updateOne({ user: a.doctor }, { rating: Math.round(agg.avg * 10) / 10, ratingCount: agg.n });
  res.status(201).json({ review });
}));

r.get('/queue', auth, role('operator'), wrap(async (req, res) => {
  const { date, progress } = req.query;
  const filter = { doctor: req.user._id, status: { $in: ['Confirmed', 'Completed'] }, ...(date && { date }), ...(progress && { progress }) };
  const data = await Appointment.find(filter).populate('patient', 'name email phone image').sort({ date: 1, startTime: 1 }).lean();
  res.json({ data });
}));

r.get('/patient/:patientId/history', auth, role('operator'), wrap(async (req, res) => {
  const data = await Appointment.find({ doctor: req.user._id, patient: req.params.patientId, status: { $in: ['Confirmed', 'Completed'] } })
    .select('date startTime symptoms progress status prescription').sort({ date: -1 }).lean();
  res.json({ data });
}));

const mine = async (req) => {
  const a = await Appointment.findOne({ _id: req.params.id, doctor: req.user._id });
  if (!a) throw new ApiError(404, 'Appointment not found');
  if (a.status !== 'Confirmed' && a.status !== 'Completed') throw new ApiError(409, 'This appointment is not confirmed yet');
  return a;
};

r.patch('/:id/progress', auth, role('operator'), wrap(async (req, res) => {
  const a = await mine(req);
  const next = { Pending: 'In-Progress', 'In-Progress': 'Completed' }[a.progress];
  if (!next) throw new ApiError(409, 'This appointment is already completed');
  a.progress = next;
  if (next === 'Completed') a.status = 'Completed';
  await a.save();
  res.json({ appointment: a });
}));

r.patch('/:id/attendance', auth, role('operator'), wrap(async (req, res) => {
  const a = await mine(req);
  a.attended = Boolean(req.body.attended);
  await a.save();
  res.json({ appointment: a });
}));

r.patch('/:id/prescription', auth, role('operator'), wrap(async (req, res) => {
  const a = await mine(req);
  const text = String(req.body.text || '').trim();
  if (!text) throw new ApiError(400, 'Prescription text is required');
  const medicines = (Array.isArray(req.body.medicines) ? req.body.medicines : []).slice(0, 20)
    .map((m) => ({ name: String(m.name || '').slice(0, 80), dose: String(m.dose || '').slice(0, 80), days: Number(m.days) || 0 }));
  a.prescription = { text: text.slice(0, 3000), medicines, notesUrl: String(req.body.notesUrl || ''), issuedAt: new Date() };
  await a.save();
  res.json({ appointment: a });
}));

r.get('/:id', auth, wrap(async (req, res) => {
  const a = await Appointment.findById(req.params.id).populate('patient', 'name email phone image').lean();
  if (!a) throw new ApiError(404, 'Appointment not found');
  const uid = String(req.user._id);
  const allowed = req.user.role === 'admin' || String(a.doctor) === uid || String(a.patient._id) === uid;
  if (!allowed) throw new ApiError(403, 'You do not have permission to view this appointment');
  res.json({ appointment: a });
}));

export default r;
