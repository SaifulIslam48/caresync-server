import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { Department, DoctorProfile, Ticket, User } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { ApiError, wrap, emailOk } from '../../utils.js';

const r = Router();

r.get('/departments', wrap(async (req, res) => {
  const [deps, counts] = await Promise.all([
    Department.find().sort({ name: 1 }).lean(),
    DoctorProfile.aggregate([
      { $match: { status: 'approved', badge: true, suspended: false } },
      { $group: { _id: '$department', doctors: { $sum: 1 } } },
    ]),
  ]);
  const map = Object.fromEntries(counts.map((c) => [c._id, c.doctors]));
  res.json({ data: deps.map((d) => ({ ...d, doctors: map[d.name] || 0 })) });
}));

r.post('/contact', rateLimit({ windowMs: 10 * 60 * 1000, limit: 5, message: { success: false, message: 'Too many messages. Try again later.' } }),
  wrap(async (req, res) => {
    const { name, email, subject, message } = req.body;
    if (!name || name.trim().length < 2) throw new ApiError(400, 'Name must be at least 2 characters');
    if (!emailOk(email)) throw new ApiError(400, 'Enter a valid email address');
    if (!subject || !message || message.trim().length < 10) throw new ApiError(400, 'Subject and a message of 10+ characters are required');
    const ticket = await Ticket.create({ name: name.trim(), email, subject: subject.trim().slice(0, 120), message: message.trim().slice(0, 2000) });
    res.status(201).json({ message: 'Your message has been received. Our team will reply soon.', ticketId: ticket._id });
  }));

r.get('/wishlist', auth, role('user'), wrap(async (req, res) => {
  const u = await User.findById(req.user._id).populate({ path: 'wishlist', match: { status: 'approved', badge: true, suspended: false } }).lean();
  res.json({ data: u.wishlist });
}));

r.post('/wishlist/:doctorId', auth, role('user'), wrap(async (req, res) => {
  const id = req.params.doctorId;
  if (!mongoose.isValidObjectId(id) || !(await DoctorProfile.exists({ _id: id }))) throw new ApiError(404, 'Doctor not found');
  const saved = req.user.wishlist.some((x) => String(x) === id);
  await User.updateOne({ _id: req.user._id }, saved ? { $pull: { wishlist: id } } : { $addToSet: { wishlist: id } });
  res.json({ saved: !saved });
}));

export default r;
