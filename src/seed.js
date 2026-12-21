import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import { User, DoctorProfile, Department, Slot, Appointment, Payment, Review, Ticket } from './models.js';

await connectDB();
if (process.argv.includes('--reset')) {
  await Promise.all([User, DoctorProfile, Department, Slot, Appointment, Payment, Review, Ticket].map((m) => m.deleteMany({})));
  console.log('Database cleared');
}

const hash = (p) => bcrypt.hash(p, 10);
const ymd = (offset) => new Date(Date.now() + 6 * 3600 * 1000 + offset * 864e5).toISOString().slice(0, 10);

const departments = [
  ['Cardiology', 'Heart and blood pressure'], ['Neurology', 'Brain, nerves and migraine'], ['Pediatrics', 'Child health and vaccines'],
  ['Dermatology', 'Skin, hair and allergy'], ['Orthopedics', 'Bones, joints and spine'], ['General Medicine', 'Fever, infection and check-ups'],
];
for (const [name, description] of departments) await Department.updateOne({ name }, { name, description }, { upsert: true });

const upsertUser = (email, data) => User.findOneAndUpdate({ email }, { email, ...data }, { upsert: true, new: true, setDefaultsOnInsert: true });

// Test credentials (also listed in the README)
await upsertUser('admin@caresync.com', { name: 'Admin User', role: 'admin', password: await hash('Admin@1234') });
await upsertUser('patient@caresync.com', { name: 'Rafi Ahmed', role: 'user', password: await hash('Patient@1234') });

const doctors = [
  ['doctor@caresync.com', 'Dr. Ayesha Rahman', 'Cardiology', 'Dhaka', 4.9, 1200, 'In-person', 'BMDC-48213'],
  ['imran@caresync.com', 'Dr. Imran Hossain', 'Neurology', 'Chattogram', 4.8, 1500, 'Online', 'BMDC-39021'],
  ['nusrat@caresync.com', 'Dr. Nusrat Jahan', 'Dermatology', 'Dhaka', 4.9, 900, 'Online', 'BMDC-52144'],
  ['tanvir@caresync.com', 'Dr. Tanvir Ahmed', 'Pediatrics', 'Cumilla', 4.7, 700, 'In-person', 'BMDC-41876'],
  ['shirin@caresync.com', 'Dr. Shirin Khan', 'Orthopedics', 'Sylhet', 4.8, 1100, 'In-person', 'BMDC-36590'],
  ['mahbub@caresync.com', 'Dr. Mahbub Alam', 'General Medicine', 'Dhaka', 4.6, 600, 'Online', 'BMDC-60318'],
  ['rafiq@caresync.com', 'Dr. Rafiq Chowdhury', 'Cardiology', 'Chattogram', 4.7, 1400, 'In-person', 'BMDC-44731'],
  ['sabina@caresync.com', 'Dr. Sabina Yasmin', 'General Medicine', 'Cumilla', 4.8, 650, 'In-person', 'BMDC-57402'],
];
const times = [['10:00', '10:30'], ['10:30', '11:00'], ['11:00', '11:30'], ['14:00', '14:30'], ['16:00', '16:30']];

for (const [email, name, department, city, rating, fee, mode, registrationNo] of doctors) {
  const user = await upsertUser(email, { name, role: 'operator', password: await hash('Doctor@1234') });
  const clinic = `${city} Specialist Care`;
  await DoctorProfile.findOneAndUpdate({ user: user._id }, {
    user: user._id, name, department, city, clinic, fee, modes: [mode], registrationNo, rating,
    ratingCount: 80 + Math.floor(Math.random() * 120), status: 'approved', badge: true, suspended: false,
    bio: `${department} specialist consulting at ${clinic}.`, experience: 8 + Math.floor(Math.random() * 10),
  }, { upsert: true, setDefaultsOnInsert: true });
  for (let d = 1; d <= 7; d++)
    for (const [startTime, endTime] of times)
      await Slot.updateOne({ doctor: user._id, date: ymd(d), startTime }, { $setOnInsert: { doctorName: name, clinic, department, endTime, fee, mode, isBooked: false } }, { upsert: true });
}

const pend = await upsertUser('kamal@caresync.com', { name: 'Dr. Kamal Uddin', role: 'operator', password: await hash('Doctor@1234') });
await DoctorProfile.findOneAndUpdate({ user: pend._id }, { user: pend._id, name: pend.name, department: 'Neurology', city: 'Dhaka', registrationNo: 'BMDC-48213X', status: 'pending' }, { upsert: true, setDefaultsOnInsert: true });

console.log('Seed complete.\nAdmin:   admin@caresync.com / Admin@1234\nDoctor:  doctor@caresync.com / Doctor@1234\nPatient: patient@caresync.com / Patient@1234');
await mongoose.disconnect();
