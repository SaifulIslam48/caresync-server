import { Router } from 'express';
import mongoose from 'mongoose';
import { Slot, DoctorProfile } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, idParam, today, slotStart, TIME, DATE } from '../../utils.js';

const r = Router();
r.param('id', idParam);

r.get('/', wrap(async (req, res) => {
  const { doctorId, date } = req.query;
  if (!mongoose.isValidObjectId(doctorId)) throw new ApiError(400, 'doctorId is required');
  const profile = await DoctorProfile.exists({ user: doctorId, status: 'approved', badge: true, suspended: false });
  if (!profile) return res.json({ data: [] });
  const filter = { doctor: doctorId, isBooked: false, date: date || { $gte: today() } };
  res.json({ data: await Slot.find(filter).sort({ date: 1, startTime: 1 }).lean() });
}));

const overlaps = (doctor, date, start, end, ignoreId) =>
  Slot.exists({ doctor, date, startTime: { $lt: end }, endTime: { $gt: start }, ...(ignoreId && { _id: { $ne: ignoreId } }) });

const validate = ({ date, startTime, endTime, fee, mode }) => {
  if (!DATE.test(date || '') || isNaN(Date.parse(date))) throw new ApiError(400, 'Date must be YYYY-MM-DD');
  if (date < today()) throw new ApiError(400, 'Slot date cannot be in the past');
  if (!TIME.test(startTime || '') || !TIME.test(endTime || '')) throw new ApiError(400, 'Times must be HH:mm');
  if (startTime >= endTime) throw new ApiError(400, 'End time must be after start time');
  if (slotStart(date, startTime) < new Date()) throw new ApiError(400, 'Slot start time cannot be in the past');
  if (!['In-person', 'Online'].includes(mode)) throw new ApiError(400, 'Mode must be In-person or Online');
  if (isNaN(+fee) || +fee < 0) throw new ApiError(400, 'Fee must be a positive number');
};

r.post('/', auth, role('operator'), wrap(async (req, res) => {
  validate(req.body);
  const profile = await DoctorProfile.findOne({ user: req.user._id });
  if (!profile || profile.status !== 'approved' || !profile.badge || profile.suspended)
    throw new ApiError(403, 'Your verified profile must be approved by an admin before you can create slots');
  const { date, startTime, endTime, fee, mode } = req.body;
  if (await overlaps(req.user._id, date, startTime, endTime))
    throw new ApiError(409, 'You already have a slot at this time', 'SLOT_OVERLAP');
  const slot = await Slot.create({
    doctor: req.user._id, doctorName: req.user.name, clinic: profile.clinic, department: profile.department,
    date, startTime, endTime, fee: +fee, mode,
  });
  res.status(201).json({ slot });
}));

r.get('/mine', auth, role('operator'), wrap(async (req, res) => {
  const filter = { doctor: req.user._id, ...(req.query.date && { date: req.query.date }) };
  res.json({ data: await Slot.find(filter).sort({ date: 1, startTime: 1 }).lean() });
}));

r.patch('/:id', auth, role('operator'), wrap(async (req, res) => {
  const slot = await Slot.findOne({ _id: req.params.id, doctor: req.user._id });
  if (!slot) throw new ApiError(404, 'Slot not found');
  if (slot.isBooked) throw new ApiError(409, 'A booked slot cannot be edited');
  const next = { date: slot.date, startTime: slot.startTime, endTime: slot.endTime, fee: slot.fee, mode: slot.mode, ...req.body };
  validate(next);
  if (await overlaps(req.user._id, next.date, next.startTime, next.endTime, slot._id))
    throw new ApiError(409, 'You already have a slot at this time', 'SLOT_OVERLAP');
  Object.assign(slot, { date: next.date, startTime: next.startTime, endTime: next.endTime, fee: +next.fee, mode: next.mode });
  await slot.save();
  res.json({ slot });
}));

r.delete('/:id', auth, role('operator'), wrap(async (req, res) => {
  const slot = await Slot.findOne({ _id: req.params.id, doctor: req.user._id });
  if (!slot) throw new ApiError(404, 'Slot not found');
  if (slot.isBooked) throw new ApiError(409, 'A booked slot cannot be removed');
  await slot.deleteOne();
  res.json({ message: 'Slot removed' });
}));

export default r;
