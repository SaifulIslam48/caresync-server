import jwt from 'jsonwebtoken';
import { User } from '../models.js';
import { ApiError, wrap } from '../utils.js';

export const auth = wrap(async (req, res, next) => {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : req.cookies?.token;
  if (!token) throw new ApiError(401, 'Authentication required');
  let payload;
  try { payload = jwt.verify(token, process.env.JWT_SECRET); }
  catch { throw new ApiError(401, 'Invalid or expired token'); }
  const user = await User.findById(payload.id);
  if (!user) throw new ApiError(401, 'Account not found');
  if (user.suspended) throw new ApiError(403, 'This account has been suspended');
  req.user = user;
  next();
});

export const role = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : next(new ApiError(403, 'You do not have permission to access this resource'));
