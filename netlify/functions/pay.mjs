import { getStore } from '@netlify/blobs';

const STORE = 'sideout-board';
const KEY = 'state';
const PENDING_TTL = 15 * 60 * 1000; // An unpaid link holds the slot for 15 minutes.
const RATES = { day: 300, night: 350, dayEnd: 16 * 60 };

const json = (data, status) =>
  new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

const str = (v, max) => String(v == null ? '' : v).slice(0, max);

const minutes = time => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
  return m && +m[1] < 24 && +m[2] < 60 ? (+m[1]) * 60 + (+m[2]) : -1;
};

function price(start, end) {
  const s = minutes(start), e = minutes(end);
  if (s < 0 || e <= s) return 0;
  const cut = Math.min(Math.max(RATES.dayEnd, s), e);
  const dayMin = cut - s, nightMin = e - cut;
  return Math.round(dayMin / 60 * RATES.day + nightMin / 60 * RATES.night);
}

// Today in Manila (UTC+8, no daylight saving).
function manilaToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function makeTicket(bookings) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tries = 0; tries < 20; tries++) {
    let code = '';
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    const id = 'SP-' + code.slice(0, 3) + '-' + code.slice(3);
    if (!bookings.some(b => b.ticket === id)) return id;
  }
  return 'SP-' + Date.now().toString(36).toUpperCase();
}

// Abandoned payment links expire. Paid bookings, manual QR claims, and approved
// bookings stay until the organizer approves or rejects them.
function isExpiredPending(b, now) {
  return !!b && b.approved === false && b.paid === false && !b.submitted && now - (Number(b.createdAt) || 0) > PENDING_TTL;
}

function blocksSlot(b, now) {
  if (b.approved !== false) return true;
  if (b.paid === true || b.submitted === true) return true;
  return now - (Number(b.createdAt) || 0) <= PENDING_TTL;
}

async function readState(store) {
  const s = await store.get(KEY, { type: 'json' });
  if (s && Array.isArray(s.bookings)) return s;
  return {
    version: 1,
    published: false,
    date: manilaToday(),
    title: 'Sideout Picklehub',
    tagline: 'Court Schedule & Bookings',
    contact: { facebook: '', qr: 'qrpayment.jpeg' },
    bookings: [],
    updatedAt: Date.now()
  };
}

function publicBooking(b) {
  return {
    id: b.id, ticket: b.ticket, name: b.name, phone: b.phone, email: b.email,
    court: b.court, date: b.date, start: b.start, end: b.end, notes: b.notes,
    amount: b.amount, payment: b.payment, paid: !!b.paid, approved: b.approved !== false
  };
}

export default async (req) => {
  const store = getStore({ name: STORE, consistency: 'strong' });
  const url = new URL(req.url);
  try {
    if (req.method === 'GET') {
      const id = url.searchParams.get('status');
      if (!id) return json({ error: 'Missing booking id.' }, 400);
      const st = await readState(store);
      const now = Date.now();
      const b = st.bookings.find(x => x.id === id);
      if (!b) return json({ status: 'missing' });
      if (b.paid === true) return json({ status: 'paid', booking: publicBooking(b) });
      if (isExpiredPending(b, now)) return json({ status: 'expired' });
      return json({ status: 'pending' });
    }

    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

    const secret = (process.env.PAYMONGO_SECRET_KEY || '').trim();
    if (!secret) {
      return json({ error: 'Online payment is not set up yet. Add PAYMONGO_SECRET_KEY in Netlify.', code: 'not_configured' }, 503);
    }

    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'Invalid JSON.' }, 400); }
    const date = str(body.date, 10).trim();
    const court = str(body.court, 80).trim();
    const start = str(body.start, 5).trim();
    const end = str(body.end, 5).trim();
    const name = str(body.name, 120).trim();
    const phone = str(body.phone, 40).trim();
    const email = str(body.email, 120).trim();
    const notes = str(body.notes, 500).trim();

    if (!date || !court || !name || !phone || minutes(start) < 0 || minutes(end) < 0) {
      return json({ error: 'Fill name, mobile, date, court, and time.' }, 400);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < manilaToday()) {
      return json({ error: 'Choose today or a future date.' }, 400);
    }
    if (minutes(end) <= minutes(start)) return json({ error: 'End time must be after start time.' }, 400);
    const amount = price(start, end);
    if (amount < 1) return json({ error: 'Invalid booking amount.' }, 400);

    const now = Date.now();
    const st = await readState(store);
    st.bookings = st.bookings.filter(x => x && !isExpiredPending(x, now));
    const conflict = st.bookings.find(x =>
      String(x.date || '') === date &&
      String(x.court || '').trim().toLowerCase() === court.toLowerCase() &&
      minutes(x.start) < minutes(end) && minutes(start) < minutes(x.end) &&
      blocksSlot(x, now)
    );
    if (conflict) return json({ error: 'That slot was just booked. Please pick another time.' }, 409);

    const booking = {
      id: 'b' + Math.random().toString(36).slice(2, 10),
      date, court, start, end,
      title: name, name, phone, email, notes,
      ticket: makeTicket(st.bookings),
      paid: false,
      approved: false,
      payment: 'PayMongo (GCash / Maya)',
      amount,
      createdAt: now
    };
    st.bookings.push(booking);
    st.updatedAt = now;
    await store.setJSON(KEY, st);

    let pm;
    try {
      const r = await fetch('https://api.paymongo.com/v1/payment_links', {
        method: 'POST',
        headers: {
          authorization: 'Basic ' + Buffer.from(secret + ':').toString('base64'),
          'content-type': 'application/json',
          accept: 'application/json'
        },
        body: JSON.stringify({
          amount: Math.round(amount * 100),
          currency: 'PHP',
          description: ('Sideout Picklehub - ' + court + ', ' + date + ', ' + start + '-' + end + ' (' + name + ')').slice(0, 1000),
          remarks: ('Ticket ' + booking.ticket).slice(0, 1000),
          metadata: { booking_id: booking.id, ticket: booking.ticket }
        })
      });
      pm = await r.json().catch(() => null);
      const link = pm && pm.data;
      if (!r.ok || !link || !link.url) {
        const detail = pm && pm.errors && pm.errors[0] && pm.errors[0].detail;
        const err = new Error(detail || 'PayMongo did not return a payment link.');
        err.status = r.status;
        throw err;
      }
      const saved = st.bookings.find(x => x.id === booking.id);
      if (saved) {
        saved.paymongoLinkId = str(link.id, 80);
        saved.paymongoRef = str(link.reference_number, 80);
        st.updatedAt = Date.now();
        await store.setJSON(KEY, st);
      }
      return json({ checkoutUrl: link.url, booking: publicBooking(saved || booking) }, 201);
    } catch (e) {
      try {
        st.bookings = st.bookings.filter(x => x.id !== booking.id);
        st.updatedAt = Date.now();
        await store.setJSON(KEY, st);
      } catch (e2) {}
      return json({ error: 'Could not start online payment. ' + ((e && e.message) || 'Please try again.') }, 502);
    }
  } catch (e) {
    return json({ error: 'Storage error.' }, 500);
  }
};

export const config = { path: '/api/pay' };
