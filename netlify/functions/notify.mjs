import { getStore } from '@netlify/blobs';
import tls from 'node:tls';

const STORE = 'sideout-board';
const KEY = 'state';
const SENT_KEY = 'approval-emails';

const PASS = (process.env.ORGANIZER_PASSCODE || '').trim();
const GMAIL_USER = (process.env.GMAIL_USER || '').trim();
const GMAIL_APP_PASSWORD = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const FROM_NAME = (process.env.GMAIL_FROM_NAME || '').trim();

const passOk = req => !PASS || (req.headers.get('x-organizer-passcode') || '') === PASS;

const json = (data, status) =>
  new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

const str = (v, max) => String(v == null ? '' : v).slice(0, max);

function minutes(time) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
  return m && +m[1] < 24 && +m[2] < 60 ? (+m[1]) * 60 + (+m[2]) : -1;
}

function time12(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return String(t || '');
  const h = (+m[1]) % 24;
  const ap = h < 12 ? 'AM' : 'PM';
  return ((h % 12) || 12) + ':' + m[2] + ' ' + ap;
}

function dateLong(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return days[d.getUTCDay()] + ', ' + months[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
}

function durationLabel(start, end) {
  const s = minutes(start), e = minutes(end);
  if (s < 0 || e <= s) return '';
  const total = e - s, h = Math.floor(total / 60), mm = total % 60;
  if (h && mm) return h + ' hr ' + mm + ' min';
  if (h) return h + (h === 1 ? ' hour' : ' hours');
  return mm + ' min';
}

const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Minimal Gmail SMTP client (implicit TLS, port 465) ----------

function connectSmtp(host, port) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host });
    let buffer = '';
    let lines = [];
    let pending = null;
    let settled = false;

    const failPending = err => {
      if (pending) {
        const p = pending;
        pending = null;
        clearTimeout(p.t);
        p.rej(err);
      }
    };

    const check = () => {
      if (!pending) return;
      if (lines.length && /^\d{3} /.test(lines[lines.length - 1])) {
        const p = pending;
        pending = null;
        clearTimeout(p.t);
        p.res({ code: parseInt(lines[lines.length - 1].slice(0, 3), 10), lines: lines.slice() });
        lines = [];
      }
    };

    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        lines.push(buffer.slice(0, idx).replace(/\r$/, ''));
        buffer = buffer.slice(idx + 1);
      }
      check();
    });
    socket.on('error', err => {
      failPending(err);
      if (!settled) { settled = true; reject(err); }
    });
    socket.on('close', () => {
      failPending(new Error('SMTP connection closed.'));
      if (!settled) { settled = true; reject(new Error('SMTP connection closed.')); }
    });
    const connectTimer = setTimeout(() => {
      if (!settled) { settled = true; socket.destroy(); reject(new Error('SMTP connect timeout.')); }
    }, 15000);
    socket.once('secureConnect', () => {
      clearTimeout(connectTimer);
      settled = true;
      resolve({
        read(timeoutMs = 15000) {
          return new Promise((res, rej) => {
            const t = setTimeout(() => { pending = null; rej(new Error('SMTP timeout.')); }, timeoutMs);
            const p = { res, rej, t };
            if (pending) { const old = pending; pending = null; clearTimeout(old.t); old.rej(new Error('SMTP busy.')); }
            pending = p;
            check();
          });
        },
        write(s) { socket.write(s); },
        close() { try { socket.end(); } catch (e) {} }
      });
    });
  });
}

const cleanHeader = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();

function encodeWord(s) {
  s = cleanHeader(s);
  return /^[\x20-\x7E]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
}

const b64Body = s => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

function wrapMessage({ user, fromName, to, subject, text, html }) {
  const boundary = 'sideout-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const headers = [
    'From: ' + encodeWord(fromName) + ' <' + user + '>',
    'To: <' + cleanHeader(to) + '>',
    'Subject: ' + encodeWord(subject),
    'Date: ' + new Date().toUTCString(),
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"'
  ];
  const body = [
    '--' + boundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Body(text),
    '--' + boundary,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Body(html),
    '--' + boundary + '--'
  ];
  return headers.concat('', body).join('\r\n');
}

async function sendGmail({ user, pass, fromName, to, subject, text, html }) {
  const c = await connectSmtp('smtp.gmail.com', 465);
  const read = async (codes, label) => {
    const r = await c.read();
    if (!codes.includes(r.code)) throw new Error(label + ' failed (' + r.code + ')');
    return r;
  };
  try {
    await read([220], 'Greeting');
    c.write('EHLO sideout-picklehub\r\n');
    await read([250], 'EHLO');
    c.write('AUTH LOGIN\r\n');
    await read([334], 'AUTH');
    c.write(Buffer.from(user, 'utf8').toString('base64') + '\r\n');
    await read([334], 'Username');
    c.write(Buffer.from(pass, 'utf8').toString('base64') + '\r\n');
    await read([235], 'Gmail login');
    c.write('MAIL FROM:<' + user + '>\r\n');
    await read([250], 'Sender');
    c.write('RCPT TO:<' + to + '>\r\n');
    await read([250, 251], 'Recipient');
    c.write('DATA\r\n');
    await read([354], 'DATA');
    const msg = wrapMessage({ user, fromName, to, subject, text, html }).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    c.write(msg + '\r\n.\r\n');
    await read([250], 'Send');
    c.write('QUIT\r\n');
    try { await c.read(3000); } catch (e) {}
    return true;
  } finally {
    c.close();
  }
}

// ---------- Email template ----------

function buildEmail(state, b) {
  const title = str(state.title, 80) || 'Sideout Picklehub';
  const name = b.name || b.title || 'Customer';
  const amount = Number(b.amount) || 0;
  const paid = b.paid === true;
  const payLabel = paid ? 'Paid' : 'To pay at the counter';
  const when = dateLong(b.date);
  const time = time12(b.start) + ' - ' + time12(b.end);
  const dur = durationLabel(b.start, b.end);
  const fb = (state.contact && state.contact.facebook) || '';

  const subject = 'Booking confirmed - Ticket ' + (b.ticket || '') + ' - ' + when;

  const lines = [
    'Hi ' + name + ',',
    '',
    'Your booking at ' + title + ' is confirmed.',
    '',
    'Ticket ID: ' + b.ticket,
    'Court: ' + b.court,
    'Date: ' + when,
    'Time: ' + time + (dur ? ' (' + dur + ')' : ''),
    'Amount: PHP ' + amount.toLocaleString('en-US'),
    'Payment: ' + (b.payment || 'GCash / Maya') + ' - ' + payLabel
  ];
  if (b.notes) lines.push('Notes: ' + b.notes);
  lines.push('', 'Present this ticket at the counter.', '', title);
  if (fb) lines.push(fb);
  const text = lines.filter((l, i) => !(l === '' && lines[i - 1] === '')).join('\r\n');

  const row = (label, value) =>
    '<tr><td style="padding:8px 12px 8px 0;color:#6b7280;font-size:13px;white-space:nowrap;vertical-align:top">' + escHtml(label) + '</td>' +
    '<td style="padding:8px 0;font-weight:700;color:#111827">' + escHtml(value) + '</td></tr>';
  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#111827">' +
      '<h2 style="margin:0 0 4px">' + escHtml(title) + '</h2>' +
      '<p style="margin:0 0 16px;color:#374151">Hi ' + escHtml(name) + ', your booking is confirmed.</p>' +
      '<div style="border:1px solid #e5e7eb;border-radius:10px;padding:16px 18px;background:#f9fafb">' +
        '<div style="font-size:12px;color:#6b7280;letter-spacing:1px">TICKET ID</div>' +
        '<div style="font-size:22px;font-weight:800;letter-spacing:1px;margin:2px 0 12px">' + escHtml(b.ticket || '') + '</div>' +
        '<table style="border-collapse:collapse;width:100%">' +
          row('Court', b.court || '') +
          row('Date', when) +
          row('Time', time + (dur ? ' (' + dur + ')' : '')) +
          row('Amount', 'PHP ' + amount.toLocaleString('en-US')) +
          row('Payment', (b.payment || 'GCash / Maya') + ' - ' + payLabel) +
          (b.notes ? row('Notes', b.notes) : '') +
        '</table>' +
      '</div>' +
      '<p style="margin:16px 0 4px;color:#374151">Present this ticket at the counter.</p>' +
      (fb ? '<p style="margin:4px 0"><a href="' + escHtml(fb) + '" style="color:#2563eb">' + escHtml(fb) + '</a></p>' : '') +
    '</div>';

  return { subject, text, html };
}

// ---------- Handler ----------

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!passOk(req)) return json({ error: 'Passcode needed.' }, 401);
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
    return json({ error: 'Email is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD in Netlify.' }, 503);
  }
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'Invalid JSON.' }, 400); }
  const id = str(body && body.id, 64);
  if (!id) return json({ error: 'Booking id needed.' }, 400);

  const store = getStore({ name: STORE, consistency: 'strong' });
  try {
    const state = await store.get(KEY, { type: 'json' });
    if (!state || !Array.isArray(state.bookings)) return json({ error: 'Schedule not found.' }, 404);
    const b = state.bookings.find(x => x && x.id === id);
    if (!b) return json({ error: 'Booking not found.' }, 404);
    if (b.approved === false) return json({ error: 'Booking is not approved yet.' }, 409);
    const to = str(b.email, 200).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ error: 'This booking has no valid email.' }, 400);

    const sent = (await store.get(SENT_KEY, { type: 'json' })) || {};
    if (sent[b.id]) return json({ ok: true, already: true });

    const mail = buildEmail(state, b);
    await sendGmail({
      user: GMAIL_USER,
      pass: GMAIL_APP_PASSWORD,
      fromName: FROM_NAME || str(state.title, 80) || 'Sideout Picklehub',
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html
    });

    const cutoff = Date.now() - 180 * 24 * 3600 * 1000;
    const next = {};
    Object.keys(sent).forEach(k => { if (Number(sent[k]) > cutoff) next[k] = sent[k]; });
    next[b.id] = Date.now();
    await store.setJSON(SENT_KEY, next);
    return json({ ok: true, sent: true, to });
  } catch (e) {
    const raw = str(e && e.message, 160);
    console.error('notify failed:', raw);
    let detail = raw || 'Could not send the email.';
    if (/\(535\)|\(534\)/.test(raw)) detail = 'Gmail rejected the login (535). Check GMAIL_USER and use the 16-character App password in GMAIL_APP_PASSWORD, not the normal Gmail password.';
    else if (/\(421\)|\(454\)|timeout|closed/i.test(raw)) detail = 'Gmail did not answer. Try again in a minute. (' + raw + ')';
    return json({ error: 'Could not send the email.', detail }, 502);
  }
};

export const config = { path: '/api/notify' };
