import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { DoctorProfile, Department } from '../../models.js';
import { wrap, ApiError, DEPARTMENTS } from '../../utils.js';

const r = Router();
r.use(rateLimit({ windowMs: 60 * 1000, limit: 15, message: { success: false, message: 'Too many messages. Please wait a minute.' } }));

const DISCLAIMER = 'AI guidance does not replace professional medical advice.';
const EMERGENCY = /severe chest|chest pain|can'?t breathe|cannot breathe|unconscious|stroke|heavy bleeding|overdose|suicid|seizure/i;
const KEYWORDS = [
  [/chest|heart|palpit|blood pressure|breath/i, 'Cardiology'],
  [/head|migraine|dizz|numb|seiz|memory/i, 'Neurology'],
  [/child|baby|infant|kid|vaccin/i, 'Pediatrics'],
  [/skin|rash|itch|acne|hair|allerg/i, 'Dermatology'],
  [/knee|bone|joint|back pain|fracture|shoulder|spine/i, 'Orthopedics'],
];

async function askModel(history, departments) {
  const system = `You are the CareSync AI Health Assistant for a telehealth booking platform in Bangladesh.
Give general triage guidance only. Never diagnose and never prescribe medicine.
Choose exactly one department from: ${departments.join(', ')}.
If symptoms could be an emergency, set "urgent" to true and tell the user to call 999.
Reply ONLY with JSON: {"reply": "2-4 friendly sentences", "department": "<one department>", "urgent": true|false}.`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || 'gemini-2.5-flash'}:generateContent`,
      {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 500 },
        }),
      },
    );
    if (!res.ok) throw new Error(`AI provider returned ${res.status}`);
    const data = await res.json();
    return JSON.parse(data.candidates[0].content.parts[0].text);
  } finally { clearTimeout(timer); }
}

r.post('/chat', wrap(async (req, res) => {
  const messages = (Array.isArray(req.body.messages) ? req.body.messages : [])
    .filter((m) => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role))
    .slice(-10).map((m) => ({ role: m.role, content: m.content.slice(0, 1000) }));
  const last = messages.filter((m) => m.role === 'user').pop();
  if (!last) throw new ApiError(400, 'Describe your symptoms or ask a health question');

  const names = (await Department.find().select('name').lean()).map((d) => d.name);
  const departments = names.length ? names : DEPARTMENTS;
  const fullText = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');

  let out;
  try {
    if (!process.env.GEMINI_API_KEY) throw new Error('no key');
    out = await askModel(messages, departments);
  } catch (e) {

    const hit = KEYWORDS.find(([re]) => re.test(fullText));
    const department = hit ? hit[1] : 'General Medicine';
    out = { department, urgent: false, reply: `Based on your symptoms, consulting a specialist in ${department} is recommended. Please book a consultation so a doctor can examine you properly.` };
  }
  const department = departments.includes(out.department) ? out.department : 'General Medicine';
  const urgent = Boolean(out.urgent) || EMERGENCY.test(fullText);
  const reply = `${urgent ? 'If this is an emergency, call 999 or go to the nearest hospital now. ' : ''}${String(out.reply || '').slice(0, 1200)}`;

  const doctors = await DoctorProfile.find({ department, status: 'approved', badge: true, suspended: false })
    .sort({ rating: -1 }).limit(3).select('name image department city fee rating user').lean();
  res.json({ reply, department, urgent, doctors, disclaimer: DISCLAIMER });
}));

export default r;
