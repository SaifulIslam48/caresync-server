import { Router } from 'express';
import { User, DoctorProfile, Department, Appointment, Payment, Ticket } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, idParam, pageOf } from '../../utils.js';

const r = Router();
r.param('id', idParam);
r.use(auth, role('admin'));

r.get('/doctors', wrap(async (req, res) => {
  const { status } = req.query; // pending | approved | rejected
  const data = await DoctorProfile.find(status ? { status } : {}).populate('user', 'email suspended createdAt').sort({ createdAt: -1 }).lean();
  res.json({ data });
}));

r.patch('/doctors/:id/review', wrap(async (req, res) => {
  const { action } = req.body;
  if (!['approve', 'reject'].includes(action)) throw new ApiError(400, 'action must be approve or reject');
  const doctor = await DoctorProfile.findByIdAndUpdate(
    req.params.id, action === 'approve' ? { status: 'approved', badge: true } : { status: 'rejected', badge: false }, { new: true });
  if (!doctor) throw new ApiError(404, 'Doctor not found');
  res.json({ doctor });
}));

r.patch('/doctors/:id/badge', wrap(async (req, res) => {
  const doctor = await DoctorProfile.findByIdAndUpdate(req.params.id, { badge: Boolean(req.body.badge) }, { new: true });
  if (!doctor) throw new ApiError(404, 'Doctor not found');
  res.json({ doctor });
}));

r.patch('/doctors/:id/suspend', wrap(async (req, res) => {
  const suspended = Boolean(req.body.suspended);
  const doctor = await DoctorProfile.findByIdAndUpdate(req.params.id, { suspended }, { new: true });
  if (!doctor) throw new ApiError(404, 'Doctor not found');
  await User.updateOne({ _id: doctor.user }, { suspended });
  res.json({ doctor });
}));

r.get('/users', wrap(async (req, res) => {
  const { page, limit, skip } = pageOf(req.query);
  const filter = req.query.role ? { role: req.query.role } : {};
  const [data, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), User.countDocuments(filter)]);
  res.json({ data, page, limit, total, pages: Math.ceil(total / limit) });
}));

r.patch('/users/:id/role', wrap(async (req, res) => {
  if (!['admin', 'operator', 'user'].includes(req.body.role)) throw new ApiError(400, 'Invalid role');
  if (String(req.user._id) === req.params.id) throw new ApiError(409, 'You cannot change your own role');
  const user = await User.findByIdAndUpdate(req.params.id, { role: req.body.role }, { new: true });
  if (!user) throw new ApiError(404, 'User not found');
  res.json({ user });
}));

r.get('/appointments', wrap(async (req, res) => {
  const { page, limit, skip } = pageOf(req.query);
  const filter = req.query.status ? { status: req.query.status } : {};
  const [data, total] = await Promise.all([
    Appointment.find(filter).populate('patient', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Appointment.countDocuments(filter),
  ]);
  res.json({ data, page, limit, total, pages: Math.ceil(total / limit) });
}));

r.get('/transactions', wrap(async (req, res) => {
  const { page, limit, skip } = pageOf(req.query);
  const filter = req.query.status ? { status: req.query.status } : {};
  const [data, total] = await Promise.all([
    Payment.find(filter).populate('patient', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Payment.countDocuments(filter),
  ]);
  res.json({ data, page, limit, total, pages: Math.ceil(total / limit) });
}));

r.post('/departments', wrap(async (req, res) => {
  const { name, description, icon } = req.body;
  if (!name || !name.trim()) throw new ApiError(400, 'Department name is required');
  res.status(201).json({ department: await Department.create({ name: name.trim(), description, icon }) });
}));
r.patch('/departments/:id', wrap(async (req, res) => {
  const { name, description, icon } = req.body;
  const department = await Department.findByIdAndUpdate(req.params.id, { ...(name && { name }), ...(description && { description }), ...(icon && { icon }) }, { new: true, runValidators: true });
  if (!department) throw new ApiError(404, 'Department not found');
  res.json({ department });
}));
r.delete('/departments/:id', wrap(async (req, res) => {
  const dep = await Department.findById(req.params.id);
  if (!dep) throw new ApiError(404, 'Department not found');
  if (await DoctorProfile.exists({ department: dep.name })) throw new ApiError(409, 'Doctors still use this department');
  await dep.deleteOne();
  res.json({ message: 'Department removed' });
}));

r.get('/tickets', wrap(async (req, res) => res.json({ data: await Ticket.find().sort({ createdAt: -1 }).limit(200).lean() })));
r.patch('/tickets/:id', wrap(async (req, res) => {
  if (!['Open', 'In-Progress', 'Closed'].includes(req.body.status)) throw new ApiError(400, 'Invalid status');
  const ticket = await Ticket.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
  if (!ticket) throw new ApiError(404, 'Ticket not found');
  res.json({ ticket });
}));

export default r;
