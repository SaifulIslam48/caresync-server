import mongoose from 'mongoose';
const { Schema, model, models } = mongoose;

const ref = (r, o = {}) => ({ type: Schema.Types.ObjectId, ref: r, ...o });
const M = (name, schema) => models[name] || model(name, schema);
const T = { timestamps: true };

export const User = M('User', new Schema({
  name: { type: String, required: [true, 'Name is required'], trim: true, minlength: [2, 'Name must be at least 2 characters'] },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, select: false },
  role: { type: String, enum: ['admin', 'operator', 'user'], default: 'user' },
  image: String, phone: String, bio: { type: String, maxlength: 500 }, googleId: String,
  suspended: { type: Boolean, default: false },
  wishlist: [ref('DoctorProfile')],
}, T));

const doctorSchema = new Schema({
  user: ref('User', { required: true, unique: true }),
  name: String, image: String,
  department: { type: String, required: true },
  city: { type: String, required: true },
  clinic: String, bio: String, experience: Number,
  fee: { type: Number, default: 0, min: 0 },
  modes: { type: [String], enum: ['In-person', 'Online'], default: ['In-person'] },
  registrationNo: String, licenseUrl: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  badge: { type: Boolean, default: false }, 
  suspended: { type: Boolean, default: false },
  rating: { type: Number, default: 0 }, ratingCount: { type: Number, default: 0 },
}, T);
doctorSchema.index({ status: 1, badge: 1, department: 1, city: 1, fee: 1 });
export const DoctorProfile = M('DoctorProfile', doctorSchema);

export const Department = M('Department', new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  description: String, icon: String,
}, T));

const slotSchema = new Schema({
  doctor: ref('User', { required: true }), 
  doctorName: String, clinic: String, department: String,
  date: { type: String, required: true },  
  startTime: { type: String, required: true }, 
  endTime: { type: String, required: true },
  fee: { type: Number, required: true, min: 0 },
  mode: { type: String, enum: ['In-person', 'Online'], required: true },
  isBooked: { type: Boolean, default: false },
}, T);
slotSchema.index({ doctor: 1, date: 1, startTime: 1 }, { unique: true });
export const Slot = M('Slot', slotSchema);

const apptSchema = new Schema({
  patient: ref('User', { required: true }), doctor: ref('User', { required: true }),
  doctorName: String, department: String, slot: ref('Slot', { required: true }),
  date: String, startTime: String, endTime: String, fee: Number, mode: String,
  symptoms: { type: String, maxlength: 1000 },
  status: { type: String, enum: ['Pending', 'Confirmed', 'Completed', 'Cancelled'], default: 'Pending' }, // what the patient sees
  progress: { type: String, enum: ['Pending', 'In-Progress', 'Completed'], default: 'Pending' },         // what the doctor updates
  attended: { type: Boolean, default: false },
  locked: { type: Boolean, default: false }, 
  prescription: { text: String, medicines: [{ name: String, dose: String, days: Number }], notesUrl: String, issuedAt: Date },
}, T);
apptSchema.index({ doctor: 1, date: 1, startTime: 1 }, { unique: true, partialFilterExpression: { locked: true } });
apptSchema.index({ patient: 1, createdAt: -1 });
export const Appointment = M('Appointment', apptSchema);

export const Payment = M('Payment', new Schema({
  appointment: ref('Appointment', { required: true }), patient: ref('User', { required: true }), doctor: ref('User'),
  amount: { type: Number, required: true }, currency: { type: String, default: 'BDT' },
  tranId: { type: String, required: true, unique: true },
  status: { type: String, enum: ['Unpaid', 'Paid', 'Failed', 'Cancelled'], default: 'Unpaid' },
  gateway: { type: String, default: 'SSLCommerz' },
  valId: String, bankTranId: String, cardType: String, paidAt: Date, note: String,
}, T));

export const Review = M('Review', new Schema({
  appointment: ref('Appointment', { required: true, unique: true }),
  doctor: ref('User', { required: true }), patient: ref('User', { required: true }),
  rating: { type: Number, min: 1, max: 5, required: true }, comment: { type: String, maxlength: 500 },
}, T));

export const Ticket = M('Ticket', new Schema({
  name: String, email: String, subject: String, message: String,
  status: { type: String, enum: ['Open', 'In-Progress', 'Closed'], default: 'Open' },
}, T));
