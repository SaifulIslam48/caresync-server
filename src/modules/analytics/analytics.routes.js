import { Router } from 'express';
import { Appointment, Payment, Review, User } from '../../models.js';
import { auth, role } from '../../middleware/auth.js';
import { wrap } from '../../utils.js';

const r = Router();

r.get('/operator', auth, role('operator'), wrap(async (req, res) => {
  const me = req.user._id;
  const match = { doctor: me, status: { $in: ['Confirmed', 'Completed'] } };
  const [monthly, totals, rating] = await Promise.all([
    Appointment.aggregate([
      { $match: match },
      { $group: { _id: { $substr: ['$date', 0, 7] }, appointments: { $sum: 1 }, revenue: { $sum: '$fee' } } },
      { $project: { _id: 0, month: '$_id', appointments: 1, revenue: 1 } },
      { $sort: { month: 1 } },
    ]),
    Appointment.aggregate([
      { $match: match },
      { $group: { _id: null, appointments: { $sum: 1 }, revenue: { $sum: '$fee' }, patients: { $addToSet: '$patient' } } },
      { $project: { _id: 0, appointments: 1, revenue: 1, uniquePatients: { $size: '$patients' } } },
    ]),
    Review.aggregate([
      { $match: { doctor: me } },
      { $group: { _id: '$doctor', avgRating: { $avg: '$rating' }, reviews: { $sum: 1 } } },
      { $project: { _id: 0, avgRating: { $round: ['$avgRating', 2] }, reviews: 1 } },
    ]),
  ]);
  res.json({
    totals: totals[0] || { appointments: 0, revenue: 0, uniquePatients: 0 },
    rating: rating[0] || { avgRating: 0, reviews: 0 },
    monthly,
  });
}));

r.get('/admin', auth, role('admin'), wrap(async (req, res) => {
  const [revenue, users, active, topSpecialties, monthlyRevenue] = await Promise.all([
    Payment.aggregate([{ $match: { status: 'Paid' } }, { $group: { _id: null, total: { $sum: '$amount' }, transactions: { $sum: 1 } } }, { $project: { _id: 0, total: 1, transactions: 1 } }]),
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }, { $project: { _id: 0, role: '$_id', count: 1 } }]),
    Appointment.countDocuments({ status: 'Confirmed', progress: { $ne: 'Completed' } }),
    Appointment.aggregate([
      { $match: { status: { $in: ['Confirmed', 'Completed'] } } },
      { $group: { _id: '$department', appointments: { $sum: 1 }, revenue: { $sum: '$fee' } } },
      { $project: { _id: 0, department: '$_id', appointments: 1, revenue: 1 } },
      { $sort: { appointments: -1 } }, { $limit: 5 },
    ]),
    Payment.aggregate([
      { $match: { status: 'Paid' } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$paidAt' } }, revenue: { $sum: '$amount' } } },
      { $project: { _id: 0, month: '$_id', revenue: 1 } }, { $sort: { month: 1 } },
    ]),
  ]);
  res.json({
    revenue: revenue[0] || { total: 0, transactions: 0 },
    totalUsers: users.reduce((s, u) => s + u.count, 0), usersByRole: users,
    activeAppointments: active, topSpecialties, monthlyRevenue,
  });
}));

export default r;
