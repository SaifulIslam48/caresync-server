import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { User, DoctorProfile, Department } from '../../models.js';
import { auth } from '../../middleware/auth.js';
import { ApiError, wrap, signToken, setAuthCookie, passwordOk, emailOk, safeUser } from '../../utils.js';

const r = Router();

const respond = (res, user, status = 200) => {
  const token = signToken(user);
  setAuthCookie(res, token);
  res.status(status).json({ token, user: safeUser(user) });
};

r.post('/register', wrap(async (req, res) => {
  const { name, email, password, role: requestedRole = 'user', image, phone, department, city, clinic, registrationNo, licenseUrl, bio, experience, modes, fee } = req.body || {};
  const requested = String(requestedRole || 'user').trim().toLowerCase();
  const role = requested === 'patient' ? 'user' : requested === 'doctor' ? 'operator' : requested;
  if (!name || name.trim().length < 2) throw new ApiError(400, 'Name must be at least 2 characters');
  if (!emailOk(email)) throw new ApiError(400, 'Enter a valid email address');
  if (!passwordOk(password)) throw new ApiError(400, 'Password must be 6+ characters with an uppercase and a lowercase letter');
  if (!['user', 'operator'].includes(role)) throw new ApiError(400, 'Role must be patient/user or doctor/operator');
  if (await User.exists({ email: email.toLowerCase() })) throw new ApiError(409, 'An account with this email already exists');

  const feeValue = fee === undefined ? 0 : Number(fee);
  if (!Number.isFinite(feeValue) || feeValue < 0) throw new ApiError(400, 'Consultation fee must be a non-negative number');
  const experienceValue = experience === undefined ? undefined : Number(experience);
  if (experienceValue !== undefined && (!Number.isFinite(experienceValue) || experienceValue < 0)) throw new ApiError(400, 'Experience must be a non-negative number');
  const modeValues = modes === undefined ? undefined : (Array.isArray(modes) ? modes : [modes]);
  if (modeValues && (modeValues.length === 0 || modeValues.some((m) => !['In-person', 'Online'].includes(m)))) throw new ApiError(400, 'Modes must be In-person and/or Online');

  if (role === 'operator') {
    if (!department || !city || !registrationNo) throw new ApiError(400, 'Doctors must provide department, city and registration number');
    if (!(await Department.exists({ name: department }))) throw new ApiError(400, 'Unknown department');
  }
  const user = await User.create({ name, email, password: await bcrypt.hash(password, 10), role, image, phone });
  if (role === 'operator') {
    await DoctorProfile.create({
      user: user._id, name: user.name, image, department, city, clinic, registrationNo, fee: feeValue,
      ...(licenseUrl ? { licenseUrl: String(licenseUrl).trim() } : {}),
      ...(bio ? { bio: String(bio).trim() } : {}),
      ...(experienceValue !== undefined ? { experience: experienceValue } : {}),
      ...(modeValues ? { modes: modeValues } : {}),
    });
  }
  respond(res, user, 201);
}));

r.post('/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: String(email || '').toLowerCase() }).select('+password');
  if (!user || !user.password || !(await bcrypt.compare(String(password || ''), user.password)))
    throw new ApiError(401, 'Invalid email or password');
  if (user.suspended) throw new ApiError(403, 'This account has been suspended');
  respond(res, user);
}));

r.post('/google', wrap(async (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) throw new ApiError(500, 'Google login is not configured');
  let payload;
  try {
    const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
    const ticket = await client.verifyIdToken({ idToken: req.body.credential, audience: process.env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch { throw new ApiError(401, 'Google sign-in failed'); }
  let user = await User.findOne({ email: payload.email });
  if (!user) user = await User.create({ name: payload.name, email: payload.email, image: payload.picture, googleId: payload.sub, role: 'user' });
  if (user.suspended) throw new ApiError(403, 'This account has been suspended');
  respond(res, user);
}));

r.post('/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ message: 'Logged out' });
});

r.get('/me', auth, wrap(async (req, res) => {
  const profile = req.user.role === 'operator' ? await DoctorProfile.findOne({ user: req.user._id }) : null;
  res.json({ user: safeUser(req.user), profile });
}));

r.patch('/me', auth, wrap(async (req, res) => {
  const body = req.body || {};
  const update = {};
  for (const k of ['name', 'phone', 'bio', 'image']) if (typeof body[k] === 'string') update[k] = body[k].trim();
  if (update.name && update.name.length < 2) throw new ApiError(400, 'Name must be at least 2 characters');

  const professional = {};
  if (req.user.role === 'operator') {
    for (const k of ['department', 'city', 'clinic', 'registrationNo', 'licenseUrl']) {
      if (typeof body[k] === 'string') professional[k] = body[k].trim();
    }
    if (professional.department && !(await Department.exists({ name: professional.department }))) throw new ApiError(400, 'Unknown department');
    if (body.fee !== undefined) {
      const fee = Number(body.fee);
      if (!Number.isFinite(fee) || fee < 0) throw new ApiError(400, 'Consultation fee must be a non-negative number');
      professional.fee = fee;
    }
    if (body.experience !== undefined) {
      const experience = Number(body.experience);
      if (!Number.isFinite(experience) || experience < 0) throw new ApiError(400, 'Experience must be a non-negative number');
      professional.experience = experience;
    }
    if (body.modes !== undefined) {
      const modes = Array.isArray(body.modes) ? body.modes : [body.modes];
      if (modes.length === 0 || modes.some((m) => !['In-person', 'Online'].includes(m))) throw new ApiError(400, 'Modes must be In-person and/or Online');
      professional.modes = modes;
    }
  }

  const user = await User.findByIdAndUpdate(req.user._id, update, { new: true, runValidators: true });
  if (user.role === 'operator') {
    const p = { ...(update.name && { name: update.name }), ...(update.image && { image: update.image }), ...(update.bio && { bio: update.bio }), ...professional };
    if (Object.keys(p).length) await DoctorProfile.updateOne({ user: user._id }, p);
  }
  res.json({ user: safeUser(user) });
}));

export default r;
