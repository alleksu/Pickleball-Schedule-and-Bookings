import { getStore } from '@netlify/blobs';

const STORE = 'sideout-board';
const KEY = 'state';
const PASS = (process.env.ORGANIZER_PASSCODE || '').trim();
const PAY_ONLINE = !!(process.env.PAYMONGO_SECRET_KEY || '').trim();
const PENDING_TTL = 15 * 60 * 1000;

const passOk = req => !PASS || (req.headers.get('x-organizer-passcode') || '') === PASS;

const json = (data, status) =>
  new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const minutes = time => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
  const h = m ? +m[1] : -1, mi = m ? +m[2] : -1;
  return m && mi < 60 && (h < 24 || (h === 24 && mi === 0)) ? h * 60 + mi : -1;
};

function cleanBooking(b) {
  if (!b || typeof b !== 'object') return null;
  const proof = str(b.proof, 3500000);
  const proofOk = /^(data:image\/[a-z0-9.+-]+;base64,|data:application\/pdf;base64,)/i.test(proof) ? proof : '';
  return {
    id: str(b.id, 64) || 'b' + Math.random().toString(36).slice(2, 10),
    date: str(b.date, 10),
    court: str(b.court, 80),
    start: str(b.start, 5),
    end: str(b.end, 5),
    title: str(b.title, 200),
    notes: str(b.notes, 500),
    name: str(b.name, 120),
    phone: str(b.phone, 40),
    email: str(b.email, 120),
    ticket: str(b.ticket, 32),
    paid: !!b.paid,
    payment: str(b.payment, 80),
    amount: Number(b.amount) || 0,
    createdAt: Number(b.createdAt) || 0,
    approved: b.approved !== false,
    submitted: !!b.submitted,
    paymongoLinkId: str(b.paymongoLinkId, 80),
    paymongoRef: str(b.paymongoRef, 80),
    proof: proofOk,
    proofName: str(b.proofName, 120),
    proofType: str(b.proofType, 60)
  };
}

function cleanState(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.bookings)) return null;
  const contact = body.contact && typeof body.contact === 'object' ? body.contact : {};
  const bookings = body.bookings
    .slice(0, 2000)
    .map(cleanBooking)
    .filter(b => b && b.date && b.court && b.start && b.end);
  return {
    version: 1,
    published: false,
    date: str(body.date, 10),
    title: str(body.title, 80) || 'Sideout Picklehub',
    tagline: str(body.tagline, 120) || 'Court Schedule & Bookings',
    contact: { facebook: str(contact.facebook, 300), qr: str(contact.qr, 300) || 'qrpayment.jpeg' },
    bookings,
    updatedAt: Number(body.updatedAt) || Date.now()
  };
}

export default async (req) => {
  const store = getStore({ name: STORE, consistency: 'strong' });
  try {
    if (req.method === 'GET') {
      const state = await store.get(KEY, { type: 'json' });
      return json({ state: state || null, locked: !!PASS, pay: PAY_ONLINE });
    }
    if (req.method === 'POST') {
      if (new URL(req.url).searchParams.get('verify')) {
        return passOk(req) ? json({ ok: true }) : json({ error: 'Wrong passcode.' }, 401);
      }
      if (new URL(req.url).searchParams.get('booking')) {
        let body;
        try { body = await req.json(); } catch (e) { return json({ error: 'Invalid JSON.' }, 400); }
        const b = cleanBooking(body);
        if (!b || !b.date || !b.court || !b.start || !b.end || minutes(b.end) <= minutes(b.start)) {
          return json({ error: 'Invalid booking.' }, 400);
        }
        const cur = cleanState(await store.get(KEY, { type: 'json' }) || { bookings: [] });
        const s = minutes(b.start), e = minutes(b.end);
        const nowMs = Date.now();
        const holdsSlot = x => x.approved !== false || x.paid === true || x.submitted === true || nowMs - (Number(x.createdAt) || 0) <= PENDING_TTL;
        const conflict = cur.bookings.find(x =>
          x.date === b.date &&
          x.court.toLowerCase() === b.court.toLowerCase() &&
          minutes(x.start) < e && s < minutes(x.end) &&
          holdsSlot(x)
        );
        if (conflict) return json({ error: 'That slot was just booked.', conflict }, 409);
        const saved = Object.assign({}, b, { id: str(b.id, 64) || 'b' + Math.random().toString(36).slice(2, 10), paid: !!b.paid, payment: str(b.payment, 80) || 'GCash / Maya QR', ticket: str(b.ticket, 32) || ('SP-' + Math.random().toString(36).slice(2, 8).toUpperCase()) });
        cur.bookings.push(saved);
        cur.updatedAt = Date.now();
        await store.setJSON(KEY, cleanState(cur));
        return json({ ok: true, booking: saved, updatedAt: cur.updatedAt });
      }
      if (!passOk(req)) return json({ error: 'Passcode needed.' }, 401);
      let body;
      try { body = await req.json(); } catch (e) { return json({ error: 'Invalid JSON.' }, 400); }
      const state = cleanState(body);
      if (!state) return json({ error: 'Invalid schedule data.' }, 400);
      const cur = await store.get(KEY, { type: 'json' });
      if (cur && Number(cur.updatedAt) > state.updatedAt) {
        return json({ error: 'Newer data exists on the server.', state: cur }, 409);
      }
      await store.setJSON(KEY, state);
      return json({ ok: true, updatedAt: state.updatedAt });
    }
    return json({ error: 'Method not allowed.' }, 405);
  } catch (e) {
    return json({ error: 'Storage error.' }, 500);
  }
};

export const config = { path: '/api/state' };
