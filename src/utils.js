import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const rx = (s) => new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

export const DEPARTMENTS = ['Cardiology', 'Neurology', 'Pediatrics', 'Dermatology', 'Orthopedics', 'General Medicine'];
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

const prod = () => process.env.NODE_ENV === 'production';
export const signToken = (u) =>
  jwt.sign({ id: u._id, role: u.role }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
export const setAuthCookie = (res, token) =>
  res.cookie('token', token, { httpOnly: true, secure: prod(), sameSite: prod() ? 'none' : 'lax', maxAge: 7 * 24 * 3600 * 1000 });

export const passwordOk = (p) => typeof p === 'string' && /^(?=.*[a-z])(?=.*[A-Z]).{6,}$/.test(p);
export const emailOk = (e) => typeof e === 'string' && /^\S+@\S+\.\S+$/.test(e);

export const today = () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
export const slotStart = (date, time) => new Date(`${date}T${time}:00+06:00`);

export const safeUser = (u) => {
  const o = u.toObject ? u.toObject() : { ...u };
  delete o.password;
  return o;
};

export const pageOf = (q) => {
  const page = Math.max(1, parseInt(q.page) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit) || 9));
  return { page, limit, skip: (page - 1) * limit };
};

export const idParam = (req, res, next, id) =>
  mongoose.isValidObjectId(id) ? next() : next(new ApiError(404, 'Resource not found'));
