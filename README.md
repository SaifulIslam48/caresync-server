# CareSync Server

REST API for **CareSync**, a role-based telehealth and specialist booking platform.
Built with Express, MongoDB (Mongoose), JWT, Stripe Checkout payments and an AI health assistant.

- **Live API:** `https://<your-server>.vercel.app`  (replace after deploying)
- **Live site:** https://caresync-health.vercel.app


## Key features
- JWT authentication (Bearer header or httpOnly cookie), Google login, role-based middleware (`401` / `403`)
- Doctor search with compound filters, sorting and server-side pagination
- Doctor slot management with overlap prevention (doctor id, name and clinic come from the token)
- Double-booking prevention (query check plus a unique partial index in MongoDB)
- Stripe Checkout payments with server-side session verification, webhook backup, `/success`, `/fail` and `/cancel` handlers and PDF receipts
- MongoDB aggregation analytics for doctors and admins
- Admin tools: doctor verification, suspension, roles, departments, transactions, support tickets
- AI Health Assistant (Gemini) with a keyword fallback and safety disclaimers

## Local setup
```bash
npm install
cp .env.example .env      # fill in the values
npm run seed              # demo data (use seed:reset to wipe first)
npm run dev               # http://localhost:5000
```
Check it works: open `http://localhost:5000/api/health`.

## Environment variables
See `.env.example`. Never commit `.env`. `CLIENT_URL` may hold several origins separated by commas.

## Response format
Success: plain JSON (`{ data, page, limit, total, pages }` for lists).
Error: `{ "success": false, "message": "...", "code": "SLOT_TAKEN" }` with a proper status code.

## Endpoints
| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | /api/auth/register, /login, /google, /logout | public | Auth |
| GET / PATCH | /api/auth/me | any user | Restore session / update profile |
| GET | /api/doctors | public | Search: `q, department, city, mode, minFee, maxFee, sort, page, limit` |
| GET | /api/doctors/featured, /api/doctors/:id | public | Featured doctors, doctor details + open slots |
| GET | /api/departments | public | Departments with doctor counts |
| GET | /api/slots?doctorId= | public | Open slots |
| POST / GET / PATCH / DELETE | /api/slots, /slots/mine, /slots/:id | operator | Manage slots |
| POST | /api/appointments | user | Book a slot (Pending) |
| GET | /api/appointments/mine | user | My appointments |
| PATCH | /api/appointments/:id/cancel | user | Cancel a pending appointment |
| POST | /api/appointments/:id/review | user | Rate a completed consultation |
| GET | /api/appointments/queue | operator | My patients queue |
| GET | /api/appointments/patient/:patientId/history | operator | Patient symptom history |
| PATCH | /api/appointments/:id/progress, /attendance, /prescription | operator | Visit progress, attendance, prescription |
| POST | /api/payments/init | user | Start Stripe Checkout session, returns `url` |
| ALL | /api/payments/success/:tranId, /fail/:tranId, /cancel/:tranId | gateway | Callbacks, redirect to the client |
| POST | /api/payments/webhook/stripe | Stripe | Webhook confirmation (backup path) |
| GET | /api/payments/mine, /api/payments/:id/receipt | user | History, PDF receipt |
| POST | /api/ai/chat | public (rate limited) | AI triage |
| GET | /api/analytics/operator | operator | Revenue, monthly volume, ratings |
| GET | /api/analytics/admin | admin | Platform overview |
| * | /api/admin/doctors, /users, /appointments, /transactions, /departments, /tickets | admin | Admin tools |
| POST | /api/contact | public | Contact form / support ticket |
| GET / POST | /api/wishlist, /api/wishlist/:doctorId | user | Saved specialists |

## Booking and payment flow
1. Patient picks a slot: `POST /api/appointments` creates a **Pending** appointment (rejects taken slots with `409 SLOT_TAKEN`).
2. `POST /api/payments/init` returns the Stripe Checkout URL. Redirect the browser to it.
3. Stripe sends the browser to `/api/payments/success/:tranId?session_id=...`. The server re-retrieves and verifies the Checkout Session with Stripe, sets the appointment to **Confirmed**, locks the slot, then redirects to `CLIENT_URL/payment/success?tranId=...`. The `checkout.session.completed` webhook confirms the same way as a backup. Cancelled payments redirect to `/payment/cancel`.
4. The doctor moves the visit through Pending, In-Progress, Completed. The patient sees Pending, Confirmed, Completed or Cancelled.

Create these client pages: `/payment/success`, `/payment/fail`, `/payment/cancel`.

## Calling the API from Next.js
```js
const API = process.env.NEXT_PUBLIC_API_URL;
const res = await fetch(`${API}/api/doctors?department=Cardiology&page=1`, { credentials: 'include' });
// or send the saved token: headers: { Authorization: `Bearer ${token}` }
```
On every page load call `GET /api/auth/me` so private routes keep the logged-in state after a refresh.

## Deploy on Vercel
1. Push to GitHub and import the repo in Vercel (framework: Other).
2. Add every variable from `.env.example` under Settings, Environment Variables, then redeploy.
3. Set `NODE_ENV=production`, `SERVER_URL` to the deployed API URL and `CLIENT_URL` to your frontend URL.
4. In MongoDB Atlas, allow network access from anywhere (`0.0.0.0/0`) for Vercel.
5. Run `npm run seed` once from your computer with the production `MONGODB_URI`.

## Suggested commits
1. init project and Express app  2. MongoDB connection and models  3. auth (register, login, JWT)  4. role middleware and error handling
5. departments and doctor search with pagination  6. slot management with overlap prevention  7. appointments and double-booking prevention
8. doctor queue, progress and prescriptions  9. SSLCommerz payments and receipts  10. AI health assistant  11. analytics aggregation and admin routes
12. seed script, README and Vercel config
