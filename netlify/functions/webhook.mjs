import { getStore } from '@netlify/blobs';
import crypto from 'node:crypto';

const STORE = 'sideout-board';
const KEY = 'state';

const json = (data, status) =>
  new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

// PayMongo sends: Paymongo-Signature: t=<unix time>,te=<test sig>,li=<live sig>
// The signature is HMAC-SHA256 of "<t>.<raw body>" with the webhook secret.
function verifySignature(raw, secret, header) {
  const parts = {};
  String(header || '').split(',').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) parts[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  const t = parts.t;
  if (!t) return false;
  const ts = Number(t);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex');
  const a = Buffer.from(expected);
  return ['li', 'te'].some(k => {
    const sig = parts[k];
    if (!sig || sig.length !== expected.length) return false;
    try { return crypto.timingSafeEqual(a, Buffer.from(sig)); } catch (e) { return false; }
  });
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const secret = (process.env.PAYMONGO_WEBHOOK_SECRET || '').trim();
  if (!secret) return json({ error: 'Webhook secret is not set.' }, 500);

  const raw = await req.text();
  if (!verifySignature(raw, secret, req.headers.get('paymongo-signature'))) {
    return json({ error: 'Invalid signature.' }, 401);
  }

  let evt;
  try { evt = JSON.parse(raw); } catch (e) { return json({ error: 'Invalid JSON.' }, 400); }

  const attrs = evt && evt.data && evt.data.attributes;
  const type = attrs && attrs.type;
  const link = attrs && attrs.data;
  // Only payment links that were paid matter here. Acknowledge other events.
  if (!link || type !== 'link.payment.paid') return json({ received: true, ignored: true });

  const linkAttrs = link.attributes || {};
  const linkId = String(link.id || '');
  const meta = linkAttrs.metadata || {};
  const ref = String(linkAttrs.reference_number || '');

  const store = getStore({ name: STORE, consistency: 'strong' });
  const st = await store.get(KEY, { type: 'json' });
  if (!st || !Array.isArray(st.bookings)) return json({ received: true, booking: 'not found' });

  const booking = st.bookings.find(b => b && (
    (linkId && b.paymongoLinkId === linkId) ||
    (meta.booking_id && b.id === meta.booking_id) ||
    (ref && b.paymongoRef === ref)
  ));

  if (!booking) return json({ received: true, booking: 'not found' });

  if (booking.paid !== true) {
    const paidCentavos = Number(linkAttrs.amount) || 0;
    const dueCentavos = Math.round((Number(booking.amount) || 0) * 100);
    if (dueCentavos && paidCentavos + 99 < dueCentavos) {
      return json({ received: true, booking: 'amount mismatch' });
    }
    // Payment is recorded here. The booking stays pending until the organizer approves it.
    booking.paid = true;
    booking.approved = false;
    booking.payment = 'GCash / Maya via PayMongo';
    booking.paidAt = Date.now();
    st.updatedAt = Date.now();
    await store.setJSON(KEY, st);
  }
  return json({ received: true, booking: 'paid, waiting for organizer approval' });
};

export const config = { path: '/api/webhook' };
