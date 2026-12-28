import { getStore } from '@netlify/blobs';

const STORE = 'sideout-board';
const KEY = 'state';
const PASS = (process.env.ORGANIZER_PASSCODE || '').trim();

const passOk = req => !PASS || (req.headers.get('x-organizer-passcode') || '') === PASS;

const json = (data, status) =>
  new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

const str = (v, max) => String(v == null ? '' : v).slice(0, max);

function cleanState(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.bookings)) return null;
  const contact = body.contact && typeof body.contact === 'object' ? body.contact : {};
  const bookings = body.bookings
    .slice(0, 2000)
    .map(b => {
      if (!b || typeof b !== 'object') return null;
      return {
        id: str(b.id, 64) || 'b' + Math.random().toString(36).slice(2, 10),
        date: str(b.date, 10),
        court: str(b.court, 80),
        start: str(b.start, 5),
        end: str(b.end, 5),
        title: str(b.title, 200),
        notes: str(b.notes, 500)
      };
    })
    .filter(b => b && b.date && b.court && b.start && b.end);
  return {
    version: 1,
    published: false,
    date: str(body.date, 10),
    title: str(body.title, 80) || 'Sideout Picklehub',
    tagline: str(body.tagline, 120) || 'Court Schedule & Bookings',
    contact: { facebook: str(contact.facebook, 300) },
    bookings,
    updatedAt: Number(body.updatedAt) || Date.now()
  };
}

export default async (req) => {
  const store = getStore({ name: STORE, consistency: 'strong' });
  try {
    if (req.method === 'GET') {
      const state = await store.get(KEY, { type: 'json' });
      return json({ state: state || null, locked: !!PASS });
    }
    if (req.method === 'POST') {
      if (new URL(req.url).searchParams.get('verify')) {
        return passOk(req) ? json({ ok: true }) : json({ error: 'Wrong passcode.' }, 401);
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
