import { Router } from 'express';
import { DoctorProfile, Slot } from '../../models.js';
import { ApiError, wrap, rx, pageOf, idParam, today } from '../../utils.js';

const r = Router();
r.param('id', idParam);

const PUBLIC = { status: 'approved', badge: true, suspended: false };

r.get('/', wrap(async (req, res) => {
  const { q, department, city, mode, minFee, maxFee, sort = 'rating' } = req.query;
  const { page, limit, skip } = pageOf(req.query);
  if ((minFee && isNaN(+minFee)) || (maxFee && isNaN(+maxFee))) throw new ApiError(400, 'Fee filters must be numbers');

  const filter = { ...PUBLIC };
  if (department && department !== 'All') filter.department = department;
  if (city) filter.city = rx(city);
  if (mode && mode !== 'Any') filter.modes = mode;
  if (minFee || maxFee) filter.fee = { ...(minFee && { $gte: +minFee }), ...(maxFee && { $lte: +maxFee }) };
  if (q) filter.$or = ['name', 'department', 'city', 'clinic'].map((k) => ({ [k]: rx(q) }));

  const sorts = { rating: { rating: -1, ratingCount: -1 }, fee_asc: { fee: 1 }, fee_desc: { fee: -1 }, newest: { createdAt: -1 } };
  const [data, total] = await Promise.all([
    DoctorProfile.find(filter).sort(sorts[sort] || sorts.rating).skip(skip).limit(limit).lean(),
    DoctorProfile.countDocuments(filter),
  ]);
  res.json({ data, page, limit, total, pages: Math.ceil(total / limit) });
}));

r.get('/featured', wrap(async (req, res) => {
  const data = await DoctorProfile.find(PUBLIC).sort({ rating: -1, ratingCount: -1 }).limit(6).lean();
  res.json({ data });
}));

r.get('/:id', wrap(async (req, res) => {
  const doctor = await DoctorProfile.findOne({ _id: req.params.id, ...PUBLIC }).lean();
  if (!doctor) throw new ApiError(404, 'Doctor not found');
  const slots = await Slot.find({ doctor: doctor.user, isBooked: false, date: { $gte: today() } })
    .sort({ date: 1, startTime: 1 }).limit(40).lean();
  res.json({ doctor, slots });
}));

export default r;
