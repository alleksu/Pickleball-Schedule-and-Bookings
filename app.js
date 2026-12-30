(function () {
  'use strict';
  const E = SP.Engine;
  const $ = id => document.getElementById(id);
  const esc = E.esc, clone = E.clone;
  const KEY = 'sideout_booking_board_v1';
  const API = '/api/state';
  const COURTS = ['Court 1', 'Court 2'];
  const PASS_KEY = 'sideout_organizer_pass';
  const PENDING_KEY = 'sideout_pending_pay';

  let state, undoStack = [];
  let payOnline = false;
  let ui = { date: '', court: '', search: '', showPast: false, liveFull: false, fullDate: '', when: 'any' };
  let VIEW = { page: 'home' };
  let saveTimer = null;
  const cloud = { on: false, busy: false, dirty: false, error: false };
  const auth = { required: false, code: '' };

  function isLocked() { return cloud.on && auth.required && !auth.code; }
  function isApproved(b) { return !!b && b.approved !== false; }
  function publicBookings() { return state.bookings.filter(isApproved); }
  function activeBookings() {
    const now = Date.now();
    return state.bookings.filter(b => !(b.approved === false && b.paid === false && !b.submitted && now - (Number(b.createdAt) || 0) > 15 * 60 * 1000));
  }

  async function verifyPass(code) {
    try {
      const r = await fetch(API + '?verify=1', { method: 'POST', headers: { 'content-type': 'application/json', 'x-organizer-passcode': code }, body: '{}' });
      return r.ok;
    } catch (e) { return false; }
  }

  function todayISO() { return E.todayISO(); }
  function fmtDateLong(iso) { const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function fmtDateShort(iso) { const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); }
  function fmtTime12(t) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim()); if (!m) return String(t || ''); const h = (+m[1]) % 24; const ap = h < 12 ? 'AM' : 'PM'; return ((h % 12) || 12) + ':' + m[2] + ' ' + ap; }
  function slotLabel(a, b) { const fmt = h => { const ap = h % 24 < 12 ? 'AM' : 'PM'; const n = (h % 12) || 12; return { n, ap }; }; const A = fmt(a), B = fmt(b); return A.ap === B.ap ? (A.n + ' - ' + B.n + ' ' + B.ap) : (A.n + ' ' + A.ap + ' - ' + B.n + ' ' + B.ap); }
  function shiftISO(iso, days) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + days); return E.todayISO(d); }
  function hourRate(h) { return h < (E.RATES.dayEnd / 60) ? E.RATES.day : E.RATES.night; }
  function courtsForDay(dayList) { return COURTS.concat(dayList.map(b => b.court).filter(c => c && !COURTS.includes(c))).filter((v, i, a) => a.indexOf(v) === i); }

  function normalize(s) {
    s = s || {};
    s.title = s.title || 'Sideout Picklehub';
    s.tagline = s.tagline || 'Court Schedule & Bookings';
    s.contact = Object.assign({ facebook: '', qr: 'qrpayment.jpeg' }, s.contact || {});
    delete s.contact.messenger; delete s.contact.gmail;
    if (!s.contact.facebook) s.contact.facebook = 'https://www.facebook.com/people/Sideout-Pickle-Hub/61598148533946/';
    if (!s.contact.qr) s.contact.qr = 'qrpayment.jpeg';
    s.bookings = Array.isArray(s.bookings) ? s.bookings : [];
    s.bookings.forEach(b => {
      b.id = b.id || E.uid('b');
      b.proof = typeof b.proof === 'string' ? b.proof : '';
      b.proofName = typeof b.proofName === 'string' ? b.proofName : '';
      b.proofType = typeof b.proofType === 'string' ? b.proofType : '';
    });
    return s;
  }
  function defaultState() { return normalize({ version: 1, published: false, date: todayISO(), bookings: [], updatedAt: Date.now() }); }

  function loadState() {
    const pub = window.SIDEOUT_PUBLISHED && window.SIDEOUT_PUBLISHED.bookings ? normalize(clone(window.SIDEOUT_PUBLISHED)) : null;
    let local = null;
    try { const raw = localStorage.getItem(KEY); if (raw) local = normalize(JSON.parse(raw)); } catch (e) {}
    if (pub) { pub.published = true; if (local && local.localEdits && (local.updatedAt || 0) > (pub.updatedAt || 0)) return local; return pub; }
    return local || defaultState();
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { toast('Browser storage is full - use Backup JSON', true); }
      if (!cloud.on && /^https?:$/.test(location.protocol)) { await cloudGet(); updateSyncPill(); }
      cloudPost();
    }, 120);
  }

  function updateSyncPill() {
    const el = $('syncPill'); if (!el) return;
    if (window.SIDEOUT_PUBLISHED) { el.style.display = 'none'; return; }
    el.style.display = 'inline-flex';
    if (cloud.error) { el.className = 'pill past sync-pill'; el.textContent = 'Sync issue'; el.title = 'Could not reach the shared board (/api/state). Changes are saved on this device only until the function is deployed.'; }
    else if (cloud.on) { el.className = 'pill lime sync-pill'; el.textContent = 'Shared online'; el.title = 'Bookings are saved online and all visitors see the same schedule.'; }
    else { el.className = 'pill upcoming sync-pill'; el.textContent = 'This device only'; el.title = 'Bookings save in this browser only. Open the site on Netlify to share them.'; }
    const fs = $('footSync'); if (fs) fs.textContent = cloud.error ? 'Sync issue - this device only' : (cloud.on ? 'Shared online schedule' : 'This device only');
  }

  async function cloudGet() {
    cloud.on = false;
    if (!/^https?:$/.test(location.protocol)) return null;
    try {
      const r = await fetch(API, { cache: 'no-store' }); if (!r.ok) { cloud.error = true; return null; }
      const j = await r.json(); if (!j || !('state' in j)) { cloud.error = true; return null; }
      cloud.error = false; cloud.on = true; auth.required = !!j.locked; payOnline = !!j.pay; return j.state ? normalize(j.state) : null;
    } catch (e) { cloud.error = true; return null; }
  }

  async function cloudPost() {
    if (!cloud.on) return;
    if (cloud.busy) { cloud.dirty = true; return; }
    cloud.busy = true;
    try {
      do {
        cloud.dirty = false;
        const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', 'x-organizer-passcode': auth.code || '' }, body: JSON.stringify(Object.assign({}, state, { published: false })) });
        if (r.status === 401) {
          auth.code = ''; try { localStorage.removeItem(PASS_KEY); } catch (e) {}
          cloud.error = true; toast('Passcode needed. Open Organizer to unlock.', true); render();
        } else if (r.status === 409) {
          const j = await r.json().catch(() => null);
          if (j && j.state) { state = normalize(j.state); try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} cloud.error = false; render(); toast('Schedule changed on another device. Loaded the newest version.'); }
        } else if (r.ok) { cloud.error = false; } else { cloud.error = true; }
      } while (cloud.dirty);
    } catch (e) { cloud.error = true; }
    cloud.busy = false; updateSyncPill();
  }

  async function cloudRefresh() {
    if (!cloud.on || cloud.busy || $('modalBg').classList.contains('open')) return;
    const ae = document.activeElement; if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return;
    try {
      const r = await fetch(API, { cache: 'no-store' }); if (!r.ok) return; const j = await r.json(); cloud.error = false;
      if (j && j.state) { const srv = normalize(j.state); if ((srv.updatedAt || 0) > (state.updatedAt || 0)) { state = srv; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} render(); } }
    } catch (e) { cloud.error = true; }
    updateSyncPill();
  }

  async function checkPendingPayment() {
    let p = null;
    try { p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch (e) {}
    if (!p || !p.id) return;
    if (Date.now() - (Number(p.createdAt) || 0) > 2 * 60 * 60 * 1000) { try { localStorage.removeItem(PENDING_KEY); } catch (e) {} return; }
    toast('Checking your payment...');
    for (let i = 0; i < 20; i++) {
      let j = null;
      try { const r = await fetch('/api/pay?status=' + encodeURIComponent(p.id), { cache: 'no-store' }); if (r.ok) j = await r.json(); } catch (e) {}
      if (j && j.status === 'paid' && j.booking) {
        try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
        if ($('modalBg').classList.contains('open')) closeModal(false);
        cloudRefresh();
        showTicket(j.booking);
        return;
      }
      if (j && (j.status === 'missing' || j.status === 'expired')) {
        try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
        if (j.status === 'expired') toast('Payment time expired. Please book again.', true);
        else toast('This booking is no longer on the schedule. Please message us on Facebook.', true);
        return;
      }
      await new Promise(res => setTimeout(res, 3000));
    }
    toast('Payment not confirmed yet. Please wait a moment and reload the page.', true);
  }

  async function initCloud() {
    if (window.SIDEOUT_PUBLISHED) { updateSyncPill(); return; }
    const srv = await cloudGet();
    if (!cloud.on) { updateSyncPill(); return; }
    if (auth.required) { let saved = ''; try { saved = localStorage.getItem(PASS_KEY) || ''; } catch (e) {} if (saved && await verifyPass(saved)) auth.code = saved; else { try { localStorage.removeItem(PASS_KEY); } catch (e) {} } }
    if (srv) {
      if ((srv.updatedAt || 0) >= (state.updatedAt || 0) || !state.localEdits) { state = srv; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} render(); }
      else { cloudPost(); }
    } else if (state.bookings.length || state.localEdits) { cloudPost(); }
    updateSyncPill();
    setInterval(cloudRefresh, 15000);
  }

  async function syncState() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    if (!cloud.on) return;
    await cloudPost();
    let tries = 0;
    while (cloud.busy && tries++ < 100) await new Promise(r => setTimeout(r, 100));
  }

  async function sendApprovalEmail(id) {
    toast('Booking approved. Sending email...');
    try {
      const r = await fetch('/api/notify', { method: 'POST', headers: { 'content-type': 'application/json', 'x-organizer-passcode': auth.code || '' }, body: JSON.stringify({ id }) });
      const j = await r.json().catch(() => null);
      if (r.ok) toast(j && j.already ? 'Booking approved. Confirmation email was already sent.' : 'Booking approved. Confirmation email sent.');
      else if (r.status === 503) toast('Booking approved. Email is not set up yet. Check GMAIL_USER and GMAIL_APP_PASSWORD in Netlify, then redeploy.', true);
      else if (r.status === 404 && !j) toast('Booking approved. The email function is not deployed yet. Push the code and redeploy the site.', true);
      else toast('Booking approved. ' + ((j && (j.detail || j.error)) || 'Could not send the email.'), true);
    } catch (e) { toast('Booking approved. Could not reach the email function.', true); }
  }

  function commit(label, fn) {
    if (state.published || isLocked()) return;
    undoStack.push({ label, snap: clone(state) }); if (undoStack.length > 60) undoStack.shift();
    fn(); state.updatedAt = Date.now(); state.localEdits = true; save(); render();
  }

  function ticketID() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const buf = new Uint8Array(8);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
    let code = '';
    for (let i = 0; i < buf.length; i++) code += chars[buf[i] % chars.length];
    const id = 'SP-' + code.slice(0, 3) + '-' + code.slice(3);
    return state.bookings.some(b => b.ticket === id) ? ticketID() : id;
  }

  async function submitBooking(booking) {
    if (state.published) { toast('This published schedule is read-only.', true); return false; }
    if (isLocked()) {
      try {
        const r = await fetch(API + '?booking=1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(booking) });
        const j = await r.json().catch(() => null);
        if (r.status === 409) { toast('That slot was just booked. Please pick another time.', true); return false; }
        if (!r.ok) { toast((j && j.error) || 'Could not submit booking.', true); return false; }
        const saved = j.booking || booking;
        state.bookings.push(saved);
        state.updatedAt = j.updatedAt || Date.now();
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
        render();
        return saved;
      } catch (e) { toast('Could not reach the online schedule.', true); return false; }
    }
    commit('Book court', () => { state.bookings.push(booking); });
    return booking;
  }

  function downloadTicket(b) {
    const lines = [
      'SIDEOUT PICKLEHUB - BOOKING TICKET',
      '==================================',
      'Ticket ID: ' + b.ticket,
      'Status: BOOKED / PAYMENT SUCCESSFUL',
      'Name: ' + b.name,
      'Mobile: ' + (b.phone || '-'),
      'Email: ' + (b.email || '-'),
      'Court: ' + b.court,
      'Date: ' + fmtDateLong(b.date),
      'Time: ' + fmtTime12(b.start) + ' - ' + fmtTime12(b.end) + ' (' + E.durationLabel(b.start, b.end) + ')',
      'Amount: PHP ' + Number(b.amount || E.price(b.start, b.end)).toLocaleString('en-US'),
      'Payment: GCash / Maya QR',
      b.notes ? 'Notes: ' + b.notes : '',
      '',
      'Present this ticket at the court.'
    ].filter(Boolean);
    download('ticket-' + b.ticket + '.txt', lines.join('\r\n'), 'text/plain');
  }

  function showTicket(b) {
    const fb = fbUrl();
    const ok = b.approved !== false;
    openModal(`<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>${ok ? 'Confirmed' : 'Pending'}</span><h2>${ok ? 'Payment successful' : 'Booking submitted'}</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="ticket-done"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 12.5l2.5 2.5L16 9.5"/></svg><div><b>${ok ? 'Your court is booked!' : 'Waiting for organizer approval'}</b><span>${ok ? 'Present this ticket at the counter.' : 'The organizer will confirm your slot. Keep this ticket ID.'}</span></div></div>
      <div class="ticket">
        <div class="ticket__top"><span class="small muted">TICKET ID</span><b class="ticket__id">${esc(b.ticket)}</b><button class="btn btn--ghost btn--sm" type="button" id="cbCopy">Copy ID</button></div>
        <div class="ticket__grid">
          <div><span class="small muted">Name</span><b>${esc(b.name)}</b></div>
          <div><span class="small muted">Mobile</span><b>${esc(b.phone || '-')}</b></div>
          <div><span class="small muted">Court</span><b>${esc(b.court)}</b></div>
          <div><span class="small muted">Date</span><b>${esc(fmtDateLong(b.date))}</b></div>
          <div><span class="small muted">Time</span><b>${esc(fmtTime12(b.start))}–${esc(fmtTime12(b.end))} (${esc(E.durationLabel(b.start, b.end))})</b></div>
          <div><span class="small muted">Amount paid</span><b>PHP ${Number(b.amount || 0).toLocaleString('en-US')}</b></div>
          <div><span class="small muted">Payment</span><b>${esc(b.payment || 'GCash / Maya QR')}</b></div>
          <div><span class="small muted">Status</span><b class="ticket__status">${ok ? 'Booked · Paid' : (b.paid ? 'Paid · Waiting for approval' : 'Waiting for approval')}</b></div>
        </div>
        ${b.email ? `<div class="ticket__foot"><span class="small muted">Email</span> ${esc(b.email)}</div>` : ''}
        ${b.notes ? `<div class="ticket__foot"><span class="small muted">Notes</span> ${esc(b.notes)}</div>` : ''}
      </div>
      ${fb ? `<div class="ticket-help"><div><b>Any questions?</b><span class="muted small">Message the Sideout Picklehub page on Facebook.</span></div><a class="btn btn--ghost btn--sm" href="${esc(fb)}" target="_blank" rel="noopener">Message us on Facebook</a></div>` : ''}
      <div class="row end" style="margin-top:14px"><button class="btn btn--ghost" type="button" id="cbDownload">Download ticket</button><button class="btn btn--solid" type="button" data-modal="close">Done</button></div>`);
    $('cbCopy').onclick = async () => { try { await navigator.clipboard.writeText(b.ticket); toast('Ticket ID copied.'); } catch (err) { toast('Ticket ID: ' + b.ticket); } };
    $('cbDownload').onclick = () => downloadTicket(b);
  }

  function toast(msg, err) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.className = 'toast'; }, 3200);
  }
  function openModal(html) { $('modal').innerHTML = html; $('modalBg').classList.add('open'); $('modalBg').setAttribute('aria-hidden','false'); const first = $('modal').querySelector('input,select,textarea,button,a'); if (first) first.focus(); }
  function closeModal(result) { const m = $('modal'); $('modalBg').classList.remove('open'); $('modalBg').setAttribute('aria-hidden','true'); m.classList.remove('modal--lightbox', 'modal--pay', 'modal--qr'); photoIndex = -1; m.innerHTML = ''; if (m._resolve) { const r = m._resolve; m._resolve = null; r(result); } }
  const GALLERY = Array.from(document.querySelectorAll('#gallery .gallery__item')).map(el => ({ src: el.dataset.src || '', alt: el.querySelector('img')?.alt || 'Sideout Picklehub' }));
  let photoIndex = -1;
  function photoModal(src, alt) {
    const i = GALLERY.findIndex(g => g.src === src);
    photoIndex = i >= 0 ? i : 0;
    renderPhotoModal();
  }
  function photoStep(dir) { if (!GALLERY.length) return; photoIndex = (photoIndex + dir + GALLERY.length) % GALLERY.length; renderPhotoModal(); }
  function renderPhotoModal() {
    const g = GALLERY[photoIndex]; if (!g) return;
    const m = $('modal');
    m.classList.add('modal--lightbox');
    openModal(`<div class="lightbox-head"><span class="small muted">${photoIndex + 1} / ${GALLERY.length}</span><button class="icon-btn" type="button" data-modal="close" aria-label="Close photo"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="lightbox-stage"><button class="lightbox-arrow lightbox-arrow--prev" type="button" data-act="photo-prev" aria-label="Previous photo">&#8249;</button><img class="lightbox-img" src="${esc(g.src)}" alt="${esc(g.alt)}"><button class="lightbox-arrow lightbox-arrow--next" type="button" data-act="photo-next" aria-label="Next photo">&#8250;</button></div>
      <div class="lightbox-caption">${esc(g.alt)}</div>`);
    m.classList.add('modal--lightbox');
  }
  function ask(title, body, okLabel) { return new Promise(resolve => { openModal(`<div class="modal-head"><h2>${esc(title)}</h2><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><p>${body}</p><div class="row end" style="margin-top:16px"><button class="btn btn--ghost" data-modal="cancel">Cancel</button><button class="btn btn--solid" data-modal="confirm">${esc(okLabel||'Continue')}</button></div>`); $('modal')._resolve = resolve; }); }
  function fieldsHtml(items) { return items.map(f => { const id='f_'+f.k, val=f.v==null?'':f.v; if (f.type==='select') return `<div class="field"><label for="${id}">${esc(f.l)}</label><select id="${id}" name="${f.k}" ${f.attr||''}>${f.opts.map(o=>`<option value="${esc(o[0])}" ${String(val)===String(o[0])?'selected':''}>${esc(o[1])}</option>`).join('')}</select></div>`; return `<div class="field"><label for="${id}">${esc(f.l)}</label><input id="${id}" name="${f.k}" type="${f.type||'text'}" value="${esc(val)}" ${f.attr||''}></div>`; }).join(''); }
  function formData(root) { const o={}; root.querySelectorAll('[name]').forEach(el=>{ o[el.name] = el.type==='checkbox'?el.checked:el.value; }); return o; }
  function download(name, text, type) { const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:type||'text/plain'})); a.download=name; a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 1000); }


  function statusPill(b, now) { const st = E.status(b, now); const label = st === 'now' ? 'Live now' : st === 'past' ? 'Finished' : 'Upcoming'; return `<span class="pill ${st}">${label}</span>`; }

  function fbUrl() { const c = state.contact || {}; return /^https:\/\//i.test(c.facebook || '') ? c.facebook.trim() : ''; }
  function openQr(src) {
    const img = $('qrLightImg'), box = $('qrLight'); if (!img || !box) return;
    img.src = src || String((state.contact || {}).qr || 'qrpayment.jpeg').trim() || 'qrpayment.jpeg';
    box.classList.add('open'); box.setAttribute('aria-hidden', 'false');
    const btn = $('qrLightClose'); if (btn) btn.focus();
  }
  function closeQr() { const box = $('qrLight'); if (!box) return; box.classList.remove('open'); box.setAttribute('aria-hidden', 'true'); }

  function contactModal(b, ctx) {
    const c = state.contact || {}; const fb = fbUrl();
    const qr = String(c.qr || 'qrpayment.jpeg').trim();
    const hasAny = !!fb;
    const contextLine = ctx ? `<p class="muted" style="margin:0 0 12px">${esc(ctx)}</p>` : '';
    openModal(`<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>Book / Message</span><h2>${esc(b ? 'Message about this booking' : 'Message us')}</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      ${contextLine}
      ${b ? `<div class="panel-card" style="margin:0 0 14px;padding:16px"><div class="booking-time" style="font-size:20px">${esc(fmtTime12(b.start))}–${esc(fmtTime12(b.end))} <span class="muted" style="font-size:14px;font-family:var(--body);font-weight:600">${esc(b.court)}</span></div><div class="booking-meta">${esc(b.date)}${b.title ? ' · '+esc(b.title) : ''}</div></div>` : ''}
      ${hasAny ? `<div class="contact-stack">
        <a class="btn btn--solid btn--lg" href="${esc(fb)}" target="_blank" rel="noopener" style="width:100%">Message via Facebook</a>
        <a class="btn btn--ghost" href="${esc(fb)}" target="_blank" rel="noopener" style="width:100%">Open Facebook page</a>
      </div>` : '<div class="empty">Contact link has not been added yet. The organizer can add the Facebook page link in Organizer settings.</div>'}
      ${qr ? `<div class="pay-box">
        <div class="pay-box__head"><b>Pay via GCash / Maya</b><span class="muted small">Scan to pay</span></div>
        <button type="button" class="pay-box__img" data-act="qr-view" data-src="${esc(qr)}" aria-label="View larger QR code"><img src="${esc(qr)}" alt="GCash / Maya payment QR code"></button>
        <button type="button" class="pay-box__link" data-act="qr-view" data-src="${esc(qr)}">View larger QR image</button>
      </div>` : ''}
      <div class="row end" style="margin-top:14px"><button class="btn btn--ghost" data-modal="close">Close</button></div>`);
  }

  function bookModal(pre) {
    if (state.published) { toast('This published schedule is read-only.', true); return; }
    pre = pre || {};
    const today = todayISO();
    const draft = {
      name: '', phone: '', email: '',
      date: pre.date || ui.fullDate || today,
      court: pre.court && COURTS.includes(pre.court) ? pre.court : COURTS[0],
      start: pre.start || '09:00', end: pre.end || '10:00', notes: '',
      proof: '', proofName: '', proofType: ''
    };

    function readProofFile(file) {
      return new Promise((resolve, reject) => {
        if (!file) { resolve(null); return; }
        const okType = /^image\//.test(file.type) || file.type === 'application/pdf';
        if (!okType) { reject(new Error('Use an image or PDF for proof of payment.')); return; }
        if (file.size > 2 * 1024 * 1024) { reject(new Error('Proof of payment must be 2 MB or smaller.')); return; }
        const r = new FileReader();
        r.onload = () => resolve({ data: String(r.result || ''), name: String(file.name || 'proof'), type: String(file.type || '') });
        r.onerror = () => reject(new Error('Could not read the proof file.'));
        r.readAsDataURL(file);
      });
    }
    const timeOptions = (selected, from, to) => {
      const vals = [];
      for (let h = from; h <= to; h++) vals.push(String(h).padStart(2, '0') + ':00');
      if (selected && !vals.includes(selected)) vals.push(selected);
      vals.sort();
        return vals.map(v => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(fmtTime12(v))}</option>`).join('');
    };

    function showDetails() {
      openModal(`<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>Book a court</span><h2>Reserve your slot</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
        <form id="customerBookingForm" class="form-grid">
          <div class="field"><label for="cbName">Full name</label><input id="cbName" name="name" value="${esc(draft.name)}" placeholder="Your full name" required autocomplete="name"></div>
          <div class="field"><label for="cbPhone">Mobile number</label><input id="cbPhone" name="phone" type="tel" value="${esc(draft.phone)}" placeholder="09XX XXX XXXX" required autocomplete="tel"></div>
          <div class="field"><label for="cbEmail">Email (optional)</label><input id="cbEmail" name="email" type="email" value="${esc(draft.email)}" placeholder="you@example.com" autocomplete="email"></div>
          <div class="field"><label for="cbDate">Date</label><input id="cbDate" name="date" type="date" value="${esc(draft.date)}" min="${today}" required></div>
          <div class="field"><label for="cbCourt">Court</label><select id="cbCourt" name="court">${COURTS.map(c => `<option value="${esc(c)}" ${draft.court === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
          <div class="field"><label for="cbStart">Start time</label><select id="cbStart" name="start">${timeOptions(draft.start, 6, 23)}</select></div>
          <div class="field"><label for="cbEnd">End time</label><select id="cbEnd" name="end">${timeOptions(draft.end, 7, 24)}</select></div>
          <div class="field full"><label for="cbNotes">Notes (optional)</label><input id="cbNotes" name="notes" value="${esc(draft.notes)}" placeholder="Anything the organizer should know"></div>
          <div class="full"><p class="muted small" style="margin:4px 0">Rates: 6:00 AM – 4:00 PM = PHP 300/hr · 4:00 PM – 12:00 MN = PHP 350/hr.</p><p id="cbEst" style="font-weight:700;margin:6px 0 0"></p></div>
          <div class="full row end" style="margin-top:6px"><button type="button" class="btn btn--ghost" data-modal="close">Cancel</button><button class="btn btn--solid" type="submit">Continue to payment</button></div>
        </form>`);
      const form = $('customerBookingForm');
      const startEl = form.querySelector('[name="start"]'), endEl = form.querySelector('[name="end"]');
      const updateEst = () => {
        const el = $('cbEst');
        el.textContent = E.minutes(endEl.value) > E.minutes(startEl.value) ? ('Total: ' + E.priceLabel(startEl.value, endEl.value) + ' (' + E.durationLabel(startEl.value, endEl.value) + ')') : '';
      };
      updateEst();
      form.addEventListener('change', updateEst);
      form.onsubmit = e => {
        e.preventDefault();
        const f = formData(form);
        Object.assign(draft, {
          name: String(f.name || '').trim(), phone: String(f.phone || '').trim(), email: String(f.email || '').trim(),
          date: f.date, court: String(f.court || '').trim(), start: f.start, end: f.end, notes: String(f.notes || '').trim()
        });
        if (!draft.name || !draft.phone || !draft.date || !draft.court || !draft.start || !draft.end) { toast('Fill name, mobile, date, court, and time.', true); return; }
        if (draft.date < today) { toast('Choose today or a future date.', true); return; }
        if (E.minutes(draft.end) <= E.minutes(draft.start)) { toast('End time must be after start time.', true); return; }
        const conflict = E.bookingConflict(activeBookings(), draft);
        if (conflict) { toast('Sorry, ' + conflict.court + ' is booked ' + fmtTime12(conflict.start) + '–' + fmtTime12(conflict.end) + '. Pick another time.', true); return; }
        showPayment();
      };
      const nameEl = $('cbName'); if (nameEl) nameEl.focus();
    }

    function showPayment() {
      const qr = String((state.contact || {}).qr || 'qrpayment.jpeg').trim();
      const fb = fbUrl();
      openModal(`<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>Payment</span><h2>Pay via GCash / Maya</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
        <div class="pay-grid ${qr ? '' : 'pay-grid--single'}">
          <div class="pay-main">
            <div class="panel-card" style="margin:0 0 14px;padding:14px">
              <div class="booking-time" style="font-size:18px">${esc(draft.court)} � ${esc(fmtDateShort(draft.date))}</div>
              <div class="booking-meta">${esc(fmtTime12(draft.start))}-${esc(fmtTime12(draft.end))} (${esc(E.durationLabel(draft.start, draft.end))}) � ${esc(draft.name)}</div>
              <div class="pay-due"><span>Amount to send</span><b>PHP ${E.price(draft.start, draft.end).toLocaleString('en-US')}</b></div>
            </div>
            <ol class="pay-steps">
              ${payOnline ? '<li>Tap <b>Pay online</b> to open the secure PayMongo page. Pay with GCash or Maya there.</li><li>Or scan the QR code on the side and send the exact amount.</li><li>Upload your payment screenshot/reference, then tap <b>I sent it via QR</b>.</li>' : '<li>Open GCash or Maya and scan the QR code.</li><li>Send the exact amount shown above.</li><li>Upload your payment screenshot/reference, then tap <b>I have paid</b>.</li>'}
            </ol>
            <div class="proof-upload" id="cbProofZone">
              <div class="proof-upload__head">Proof of payment</div>
              <input id="cbProof" class="proof-upload__input" type="file" accept="image/*,.pdf">
              <label class="proof-upload__box" for="cbProof">
                <span class="proof-upload__ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M20 16v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2"/></svg></span>
                <span class="proof-upload__txt"><b>Upload your receipt or screenshot</b><span>Tap to choose a file, or drop it here. JPG, PNG or PDF, max 2 MB.</span></span>
              </label>
              <div id="cbProofPreview" class="proof-preview" aria-live="polite"></div>
            </div>
            <p class="muted small" style="margin:12px 0 0">${payOnline ? 'Online payment is confirmed automatically. QR payments need organizer approval.' : 'Your slot is reserved after you confirm the payment.'}</p>
            <div class="row end" style="margin-top:16px"><button class="btn btn--ghost" type="button" id="cbBack">Back</button>${payOnline ? '<button class="btn btn--ghost" type="button" id="cbPaid">I sent it via QR</button><button class="btn btn--solid" type="button" id="cbPayOnline">Pay online - GCash / Maya</button>' : '<button class="btn btn--solid" type="button" id="cbPaid">I have paid - confirm booking</button>'}</div>
            ${fb ? `<p class="muted small pay-help">Need help? <a href="${esc(fb)}" target="_blank" rel="noopener">Message us on Facebook</a></p>` : ''}
          </div>
          ${qr ? `<aside class="pay-side">
            <div class="pay-box">
              <div class="pay-box__head"><b>Scan to pay</b><span class="muted small">GCash / Maya</span></div>
              <button type="button" class="pay-box__img" data-act="qr-view" data-src="${esc(qr)}" aria-label="View larger QR code"><img src="${esc(qr)}" alt="GCash / Maya payment QR code"></button>
              <button type="button" class="pay-box__link" data-act="qr-view" data-src="${esc(qr)}">View larger QR image</button>
            </div>
          </aside>` : ''}
        </div>`);
      $('modal').classList.add('modal--pay');
      $('cbBack').onclick = showDetails;
      const proofZone = $('cbProofZone'), proofInput = $('cbProof'), proofPrev = $('cbProofPreview');
      const renderProof = () => {
        if (!proofPrev || !proofZone) return;
        if (!draft.proof) {
          proofZone.classList.remove('has-file');
          proofPrev.innerHTML = '';
          return;
        }
        proofZone.classList.add('has-file');
        const isImg = /^image\//.test(draft.proofType);
        const kb = Math.max(1, Math.round((draft.proof.length * 0.75) / 1024));
        proofPrev.innerHTML = `<div class="proof-file">${isImg ? `<img class="proof-thumb" src="${esc(draft.proof)}" alt="Payment proof preview">` : '<div class="proof-doc">PDF</div>'}<div class="proof-file__meta"><b>${esc(draft.proofName || 'Proof of payment')}</b><span class="muted small">Attached · ${kb} KB</span></div><div class="proof-file__acts"><label class="btn btn--ghost btn--sm" for="cbProof">Replace</label><button class="btn btn--ghost btn--sm proof-remove" type="button" id="cbProofRemove">Remove</button></div></div>`;
        const rm = $('cbProofRemove');
        if (rm) rm.onclick = () => { draft.proof = ''; draft.proofName = ''; draft.proofType = ''; proofInput.value = ''; renderProof(); };
      };
      const handleProof = async file => {
        if (!file) return;
        try {
          const res = await readProofFile(file);
          if (res) { draft.proof = res.data; draft.proofName = res.name; draft.proofType = res.type; renderProof(); }
        } catch (err) {
          toast((err && err.message) || 'Could not read the proof file.', true);
          proofInput.value = '';
        }
      };
      proofInput.onchange = () => handleProof(proofInput.files && proofInput.files[0]);
      proofZone.addEventListener('dragover', e => { e.preventDefault(); proofZone.classList.add('is-drag'); });
      proofZone.addEventListener('dragleave', () => proofZone.classList.remove('is-drag'));
      proofZone.addEventListener('drop', e => { e.preventDefault(); proofZone.classList.remove('is-drag'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleProof(f); });
      renderProof();
      const onlineBtn = $('cbPayOnline');
      if (onlineBtn) onlineBtn.onclick = async () => {
        if (onlineBtn.disabled) return;
        const oldLabel = onlineBtn.textContent;
        onlineBtn.disabled = true; onlineBtn.textContent = 'Opening payment page...';
        try {
          const r = await fetch('/api/pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
            name: draft.name, phone: draft.phone, email: draft.email, date: draft.date, court: draft.court, start: draft.start, end: draft.end, notes: draft.notes
          }) });
          const j = await r.json().catch(() => null);
          if (!r.ok || !j || !j.checkoutUrl) throw new Error((j && j.error) || 'Could not start online payment.');
          try { localStorage.setItem(PENDING_KEY, JSON.stringify({ id: j.booking.id, ticket: j.booking.ticket, createdAt: Date.now() })); } catch (e) {}
          location.href = j.checkoutUrl;
        } catch (err) {
          onlineBtn.disabled = false; onlineBtn.textContent = oldLabel;
          toast((err && err.message) || 'Could not start online payment.', true);
        }
      };
      $('cbPaid').onclick = async () => {
        const conflict = E.bookingConflict(activeBookings(), draft);
        if (conflict) { toast('That slot was just booked. Please pick another time.', true); showDetails(); return; }
        if (!draft.proof) { toast('Please upload proof of payment before confirming.', true); return; }
        const booking = {
          id: E.uid('b'), date: draft.date, court: draft.court, start: draft.start, end: draft.end,
          title: draft.name, name: draft.name, phone: draft.phone, email: draft.email, notes: draft.notes,
          ticket: ticketID(), paid: false, approved: false, submitted: true, payment: 'GCash / Maya QR', amount: E.price(draft.start, draft.end), createdAt: Date.now(),
          proof: draft.proof, proofName: draft.proofName, proofType: draft.proofType
        };
        const btn = $('cbPaid'); btn.disabled = true; btn.textContent = 'Confirming...';
        const ok = await submitBooking(booking);
        if (!ok) { btn.disabled = false; btn.textContent = payOnline ? 'I sent it via QR' : 'I have paid - confirm booking'; return; }
        showTicket(ok);
      };
    }

    showDetails();
  }

  function bookingModal(b) {
    const isNew = !b;
    b = b || { id: E.uid('b'), date: ui.fullDate || ui.date || todayISO(), court: COURTS[0], start: '09:00', end: '10:00', title: '', notes: '' };
    const courtOpts = (COURTS.includes(b.court) ? COURTS : COURTS.concat(b.court)).map(c => [c,c]);
    openModal(`<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>Organizer</span><h2>${isNew ? 'Add' : 'Edit'} booking</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <form id="bookingForm" class="form-grid">
        ${fieldsHtml([{k:'date',l:'Date',type:'date',v:b.date,attr:'required'},{k:'court',l:'Court',type:'select',v:b.court,attr:'required',opts:courtOpts},{k:'start',l:'Start',type:'time',v:b.start,attr:'required'},{k:'end',l:'End',type:'time',v:b.end,attr:'required'},{k:'title',l:'Event / teams',v:b.title,attr:'placeholder="Open play, Team A vs Team B"'},{k:'notes',l:'Notes',v:b.notes,attr:'placeholder="Optional"'}])}
        <div class="full"><p class="muted small" style="margin:4px 0">One-hour and back-to-back slots allowed. Rates: 6:00–16:00 = PHP 300/hr, 16:00–24:00 = PHP 350/hr.</p><p id="priceEst" style="font-weight:700;margin:6px 0 0"></p></div>
        <div class="full row end" style="margin-top:6px"><button type="button" class="btn btn--ghost" data-modal="close">Cancel</button><button class="btn btn--solid" type="submit">Save booking</button></div>
      </form>`);
    const form = $('bookingForm'); const startEl = form.querySelector('[name="start"]'); const endEl = form.querySelector('[name="end"]');
    const updatePriceEst = () => { const el = $('priceEst'); if(!el) return; const s=E.minutes(startEl.value), en=E.minutes(endEl.value); el.textContent = (s>=0 && en>s) ? ('Total: ' + E.priceLabel(startEl.value,endEl.value) + ' (' + E.durationLabel(startEl.value,endEl.value) + ')') : ''; };
    updatePriceEst();
    startEl.addEventListener('change', () => { const s=E.minutes(startEl.value); if(s<0) return; if(!(E.minutes(endEl.value)>s)) { const e=s+60; if(e<24*60) endEl.value = String(Math.floor(e/60)).padStart(2,'0')+':'+String(e%60).padStart(2,'0'); } updatePriceEst(); });
    endEl.addEventListener('change', updatePriceEst);
    form.onsubmit = e => {
      e.preventDefault(); const f = formData(form);
      const obj = Object.assign({}, b, { date:f.date, court:String(f.court||'').trim(), start:f.start, end:f.end, title:String(f.title||'').trim(), notes:String(f.notes||'').trim() });
      if (!obj.date || !obj.court || !obj.start || !obj.end) { toast('Fill date, court, start, and end.', true); return; }
      if (obj.end <= obj.start) { toast('End time must be after start time.', true); return; }
      const conflict = E.bookingConflict(state.bookings, obj);
      if (conflict) { toast('Conflict on ' + obj.court + ': ' + conflict.start + '–' + conflict.end + ' ' + (conflict.title || 'Court booking'), true); return; }
      commit(isNew ? 'Add booking' : 'Save booking', () => { const idx = state.bookings.findIndex(x=>x.id===obj.id); if (idx!==-1) state.bookings.splice(idx,1,obj); else state.bookings.push(obj); });
      closeModal(); toast('Booking saved.');
    };
  }

  function exportBookingsCSV() {
    const rows = [['date','start','end','court','title','notes']].concat(E.sortBookings(state.bookings).map(b => [b.date,b.start,b.end,b.court,b.title||'',b.notes||'']));
    download('sideout-bookings-' + todayISO() + '.csv', rows.map(r=>r.map(v=>/[",\n\r]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':v).join(',')).join('\r\n'), 'text/csv');
  }
  function publishBoard() {
    const snap = clone(state); snap.published = true; snap.updatedAt = Date.now();
    const tag = '<script src="app.js"></script>';
    const inject = '<script>window.SIDEOUT_PUBLISHED=' + JSON.stringify(snap).replace(/</g,'\\u003c') + ';</script>\n' + tag;
    const html = '<!DOCTYPE html>\n' + document.documentElement.outerHTML.replace(tag, inject);
    download('sideout-schedule.html', html, 'text/html'); toast('Published read-only sideout-schedule.html');
  }
  function restoreModal() {
    openModal(`<div class="modal-head"><h2>Restore backup JSON</h2><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="field"><label for="restoreFile">Choose backup file</label><input id="restoreFile" type="file" accept="application/json,.json"></div><div class="row end" style="margin-top:12px"><button class="btn btn--ghost" data-modal="close">Cancel</button></div>`);
    $('restoreFile').onchange = e => { const file=e.target.files[0]; if(!file) return; const r=new FileReader(); r.onload=()=>{ try { const s=normalize(JSON.parse(r.result)); s.published=false; commit('Restore backup', ()=>{ state=s; }); closeModal(); toast('Backup restored.'); } catch(err){ toast('Invalid backup file.', true); } }; r.readAsText(file); };
  }

  function renderHomeSchedule() {
    const now = new Date(), today = todayISO();
    if (!ui.fullDate) ui.fullDate = today;
    const date = ui.fullDate;
    const dayList = E.sortBookings(publicBookings()).filter(b => b.date === date);
    const courts = courtsForDay(dayList);
    let minH = 6, maxH = 24;
    dayList.forEach(b => { const s = E.minutes(b.start), e = E.minutes(b.end); if (s >= 0) minH = Math.min(minH, Math.floor(s/60)); if (e > 0) maxH = Math.max(maxH, Math.ceil(e/60)); });
    const rows = [];
    for (let h = minH; h < maxH; h++) {
      const cells = courts.map(c => {
        const hits = dayList.filter(b => String(b.court || '').toLowerCase() === c.toLowerCase() && E.minutes(b.start) < (h+1)*60 && h*60 < E.minutes(b.end));
        if (hits.length) {
          const liveHit = hits.some(b => E.status(b, now) === 'now');
          const label = hits.map(b => esc(b.title || 'Booked')).join(', ');
          const sub = hits.map(b => 'Booked · ' + esc(b.start) + '–' + esc(b.end)).join(', ');
          return `<td class="slot slot--booked ${liveHit ? 'slot--live' : ''}"><span class="slot-title">${label}</span><span class="slot-sub">${sub}</span></td>`;
        }
        const rate = hourRate(h);
        const pad = n => String(n).padStart(2, '0') + ':00';
        return `<td class="slot slot--open slot--open-btn" data-act="open-contact" data-court="${esc(c)}" data-date="${esc(date)}" data-start="${pad(h)}" data-end="${pad(h+1)}" data-time="${esc(slotLabel(h,h+1))}" title="Book ${esc(c)}"><span class="slot-price">₱${rate}</span><span class="slot-sub">Open</span></td>`;
      }).join('');
      const cls = (date === today && h === now.getHours() ? 'is-now' : '') + (date < today ? ' is-past' : '');
      rows.push(`<tr class="${cls.trim()}"><td class="time-col">${esc(slotLabel(h, h+1))}</td>${cells}</tr>`);
    }
    $('schedule-date-nav').innerHTML = `
      <button class="date-nav-btn" type="button" data-act="sched-day" data-dir="-1" aria-label="Previous day">&#8249;</button>
      <div class="date-nav-label">${esc(fmtDateShort(date))}</div>
      <button class="date-nav-btn" type="button" data-act="sched-day" data-dir="1" aria-label="Next day">&#8250;</button>
      <button class="date-nav-today" type="button" data-act="sched-day" data-dir="0">Today</button>`;
    $('scheduleDateLabel').textContent = fmtDateLong(date);
    $('scheduleClock').textContent = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    $('schedule-grid').innerHTML = `<table class="schedule-grid"><thead><tr><th class="time-col">Time</th>${courts.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }

  function renderCourtCards() {
    const now = new Date(), today = todayISO(), date = ui.fullDate || today;
    const dayList = E.sortBookings(publicBookings()).filter(b => b.date === date);
    COURTS.forEach((c, i) => {
      const el = $('courtAvail' + (i+1)); if (!el) return;
      const hits = dayList.filter(b => String(b.court||'').toLowerCase() === c.toLowerCase());
      const live = hits.find(b => E.status(b, now) === 'now');
      const next = hits.find(b => E.status(b, now) === 'upcoming');
      if (date === today && live) el.innerHTML = `<span class="avail-later">Live now until ${esc(live.end)}</span>`;
      else if (date === today && next) el.innerHTML = `<span class="avail-now">Open now</span> · Next booking ${esc(next.start)}`;
      else if (hits.length) el.innerHTML = `<span class="avail-later">${hits.length} booking${hits.length===1?'':'s'}</span> on ${esc(fmtDateShort(date))}`;
      else el.innerHTML = `<span class="avail-now">Open</span> on ${esc(fmtDateShort(date))}`;
    });
  }

  function renderFullBoard() {
    const now = new Date(), today = todayISO();
    if (!ui.fullDate) ui.fullDate = today;
    const date = ui.fullDate;
    const dayList = E.sortBookings(publicBookings()).filter(b => b.date === date);
    const courts = courtsForDay(dayList);
    let minH = 6, maxH = 24;
    dayList.forEach(b => { const s = E.minutes(b.start), e = E.minutes(b.end); if (s >= 0) minH = Math.min(minH, Math.floor(s/60)); if (e > 0) maxH = Math.max(maxH, Math.ceil(e/60)); });
    const rows = [];
    for (let h = minH; h < maxH; h++) {
      const cells = courts.map(c => {
        const hits = dayList.filter(b => String(b.court || '').toLowerCase() === c.toLowerCase() && E.minutes(b.start) < (h+1)*60 && h*60 < E.minutes(b.end));
        if (hits.length) {
          const liveHit = hits.some(b => E.status(b, now) === 'now');
          return `<td class="slot slot--booked ${liveHit ? 'slot--live' : ''}">${hits.map(b => `<span class="slot-title">${esc(b.title||'Booked')}</span><span class="slot-sub">${esc(b.start)}–${esc(b.end)}${b.notes ? ' · '+esc(b.notes):''}</span>`).join('')}</td>`;
        }
        const rate = hourRate(h);
        return `<td class="slot slot--open"><span class="slot-price">₱${rate}</span><span class="slot-sub">per hour</span></td>`;
      }).join('');
      const cls = (date === today && h === now.getHours() ? 'is-now' : '') + (date < today ? ' is-past' : '');
      rows.push(`<tr class="${cls.trim()}"><td class="time-col">${esc(slotLabel(h,h+1))}</td>${cells}</tr>`);
    }
    $('view-fullscreen').innerHTML = `
      <div class="fs-shell">
        <div class="fs-bar">
          <div class="fs-brand"><img class="fs-logo" src="logo.jpg" alt=""><div><div class="fs-title">${esc(state.title)}</div><div class="fs-sub">Court Schedule</div></div></div>
          <div class="fs-date-nav">
            <button class="date-nav-btn" type="button" data-act="full-day" data-dir="-1" aria-label="Previous day">&#8249;</button>
            <div class="date-nav-label">${esc(fmtDateShort(date))}</div>
            <button class="date-nav-btn" type="button" data-act="full-day" data-dir="1" aria-label="Next day">&#8250;</button>
            <button class="date-nav-today" type="button" data-act="full-day" data-dir="0">Today</button>
          </div>
          <div class="fs-right"><span class="pill pill--soft" id="fullClock"></span><button class="btn btn--ghost btn--sm" type="button" data-act="full-live"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg> Exit full screen</button></div>
        </div>
        <div class="schedule-shell fs-grid-shell">
          <div class="schedule-grid-wrap"><table class="schedule-grid fs-grid"><thead><tr><th class="time-col">Time</th>${courts.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>
          <div class="schedule-legend"><span class="leg"><i class="lg lg--open"></i>Open</span><span class="leg"><i class="lg lg--booked"></i>Booked</span><span class="leg"><i class="lg lg--live"></i>Live now</span><span class="leg leg--note">Rates: ₱300/hr (6AM–4PM) · ₱350/hr (4PM–12MN)</span></div>
        </div>
      </div>`;
    const fc = $('fullClock'); if (fc) fc.textContent = now.toLocaleTimeString(undefined, { hour:'2-digit', minute:'2-digit' });
    const nowRow = $('view-fullscreen').querySelector('tr.is-now'); if (nowRow && nowRow.scrollIntoView) nowRow.scrollIntoView({ block: 'center' });
  }

  function setLiveFull(on) {
    ui.liveFull = !!on;
    if (ui.liveFull) { if (!ui.fullDate) ui.fullDate = todayISO(); document.body.classList.add('fs-open'); $('view-fullscreen').hidden = false; }
    else { document.body.classList.remove('fs-open'); $('view-fullscreen').hidden = true; if (document.fullscreenElement && document.exitFullscreen) { const p=document.exitFullscreen(); if(p&&p.catch) p.catch(()=>{}); } }
    render();
    if (ui.liveFull && document.body.requestFullscreen && !document.fullscreenElement) { const p=document.body.requestFullscreen(); if(p&&p.catch) p.catch(()=>{}); }
  }

  function render() {
    const now = new Date();
    $('brandName').textContent = state.title;
    const heroLede = $('heroLede'); if (heroLede) heroLede.textContent = state.tagline || 'Play. Book. Repeat.';
    const aboutTag = $('aboutTag'); if (aboutTag) aboutTag.textContent = state.tagline || 'Court Schedule & Bookings';
    const footName = $('footName'); if (footName) footName.textContent = state.title;
    const footTag = $('footTag'); if (footTag) footTag.textContent = state.tagline || 'Play. Book. Repeat.';
    const footCopy = $('footCopy'); if (footCopy) footCopy.innerHTML = '&copy; ' + now.getFullYear() + ' ' + esc(state.title) + '. All rights reserved.';
    document.title = state.title + ' | Pickleball Courts in Samboan';
    const orgHidden = !!state.published;
    ['orgLink','orgLinkMobile','orgLinkFoot'].forEach(id => { const el=$(id); if (el) el.style.display = orgHidden ? 'none' : ''; });
    if (VIEW.page === 'organizer' && orgHidden) VIEW.page = 'home';
    $('view-home').hidden = VIEW.page !== 'home';
    $('view-dates').hidden = VIEW.page !== 'dates';
    $('view-organizer').hidden = VIEW.page !== 'organizer';
    $('view-fullscreen').hidden = !ui.liveFull;
    document.body.classList.toggle('fs-open', ui.liveFull);
    updateSyncPill();
    renderHomeSchedule();
    renderCourtCards();
    if (VIEW.page === 'dates') renderDates();
    if (VIEW.page === 'organizer') renderOrganizer();
    if (ui.liveFull) renderFullBoard();
  }

  function renderDates() {
    const now = new Date(), today = todayISO();
    if (!ui.date) ui.date = today;
    const courts = [...new Set(COURTS.concat(publicBookings().map(b => b.court).filter(Boolean)))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    const q = ui.search.trim().toLowerCase();
    const rows = E.sortBookings(publicBookings()).filter(b => {
      if (ui.date && b.date !== ui.date) return false;
      if (ui.court && b.court !== ui.court) return false;
      if (q && !(b.title+' '+b.court+' '+(b.notes||'')).toLowerCase().includes(q)) return false;
      if (!ui.showPast && E.status(b, now) === 'past') return false;
      return true;
    });
    const strip = Array.from({length:7}, (_,i)=>{ const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+i); const key=E.todayISO(d); const label=i===0?'Today':i===1?'Tomorrow':d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}); return `<button class="chip ${ui.date===key?'on':''}" data-act="pick-date" data-date="${key}">${esc(label)}</button>`; }).join('');
    $('view-dates').innerHTML = `
      <div class="page-wrap">
        <div class="page-head"><span class="eyebrow"><span class="dot"></span>All dates</span><h1>Schedule by date</h1><p>Browse all court bookings by day, court, or name.</p></div>
        <div class="panel-card">
          <div class="card-top"><div><h2>Find a booking</h2><p class="muted">Filter by date, court, or search.</p></div><button class="btn btn--ghost btn--sm no-print" type="button" data-act="print">Print</button></div>
          <div class="chips" style="margin-bottom:16px"><button class="chip ${ui.date===''?'on':''}" data-act="pick-date" data-date="">All dates</button>${strip}</div>
          <div class="filters">
            <div class="field"><label for="schDate">Date</label><input id="schDate" type="date" value="${esc(ui.date)}"></div>
            <div class="field"><label for="schCourt">Court</label><select id="schCourt"><option value="">All courts</option>${courts.map(c=>`<option value="${esc(c)}" ${ui.court===c?'selected':''}>${esc(c)}</option>`).join('')}</select></div>
            <div class="field"><label for="schSearch">Search</label><input id="schSearch" value="${esc(ui.search)}" placeholder="Title, court, notes"></div>
            <div class="field"><label>&nbsp;</label><label class="check"><input id="schPast" type="checkbox" ${ui.showPast?'checked':''}> Show finished</label></div>
          </div>
        </div>
        <div class="panel-card">
          <div class="card-top"><h2>${rows.length} booking${rows.length===1?'':'s'}</h2></div>
          ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Court</th><th>Event</th><th>Notes</th><th>Status</th><th class="no-print">Contact</th></tr></thead><tbody>${rows.map(b=>`<tr>
            <td>${esc(b.date)}</td><td><b>${esc(b.start)}–${esc(b.end)}</b><div class="muted small">${esc(E.durationLabel(b.start,b.end))}${E.price(b.start,b.end)?' · '+esc(E.priceLabel(b.start,b.end)):''}</div></td><td>${esc(b.court)}</td><td><b>${esc(b.title||'Court booking')}</b>${b.ticket?`<div class="muted small">${esc(b.ticket)}${b.phone?' · '+esc(b.phone):''}</div>`:''}</td><td class="muted">${esc(b.notes||'')}</td><td>${statusPill(b, now)}</td><td class="no-print"><button class="btn btn--ghost btn--sm" data-act="contact" data-id="${b.id}">Message</button></td>
          </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No bookings match these filters.</div>'}
        </div>
      </div>`;
  }

  function renderOrganizer() {
    if (isLocked()) return renderOrganizerLock();
    const now = new Date(), all = E.sortBookings(state.bookings), c = state.contact;
    const pending = all.filter(b => b.approved === false);
    const conflicts = new Set();
    all.forEach(b => { const x = E.bookingConflict(all, b); if (x) { conflicts.add(b.id); conflicts.add(x.id); } });
    $('view-organizer').innerHTML = `
      <div class="page-wrap">
        <div class="page-head"><span class="eyebrow"><span class="dot"></span>Organizer</span><h1>Manage bookings</h1><p>Add, edit, and publish the court schedule. On Netlify, saved changes sync online for all visitors.</p></div>
        ${cloud.on && !auth.required ? '<div class="panel-card" style="border-color:#5a5a2a;background:#23271d"><p class="muted" style="margin:0">Organizer is open to anyone with this link. Set <b>ORGANIZER_PASSCODE</b> in Netlify (Site settings → Environment variables) and redeploy to require a passcode.</p></div>' : ''}
        <div class="panel-card">
          <div class="card-top"><div><h2>Contact & settings</h2><p class="muted">Visitors use these links when they tap Message/Book, and the QR to pay via GCash or Maya.</p></div></div>
          <form id="contactForm"><div class="form-grid">
            <div class="field"><label for="ctFacebook">Facebook page URL</label><input id="ctFacebook" name="facebook" type="url" value="${esc(c.facebook || '')}" placeholder="https://www.facebook.com/yourpage"></div>
            <div class="field"><label for="ctQr">GCash / Maya QR image</label><input id="ctQr" name="qr" value="${esc(c.qr || '')}" placeholder="qrpayment.jpeg or https://..."></div>
            <div class="field"><label for="ctTagline">Tagline</label><input id="ctTagline" name="tagline" value="${esc(state.tagline || '')}" placeholder="Court Schedule & Bookings"></div>
          </div><div class="row end" style="margin-top:14px"><button class="btn btn--solid" type="submit">Save settings</button></div></form>
        </div>
        ${pending.length ? `<div class="panel-card" style="border-color:#5a5a2a;background:#23271d">
          <div class="card-top"><div><h2>Pending approval (${pending.length})</h2><p class="muted">Bookings from customers. Approve to show them on the schedule. Reject to free the slot.</p></div></div>
          <div class="table-wrap"><table><thead><tr><th>Ticket ID</th><th>Customer</th><th>Court</th><th>Date</th><th>Time</th><th>Amount</th><th>Payment</th><th class="no-print">Actions</th></tr></thead><tbody>${pending.map(b=>`<tr>
            <td><b>${esc(b.ticket||'-')}</b></td>
            <td><b>${esc(b.name || b.title || 'Customer')}</b>${b.phone?`<div class="muted small">${esc(b.phone)}</div>`:''}${b.email?`<div class="muted small">${esc(b.email)}</div>`:''}</td>
            <td>${esc(b.court)}</td><td>${esc(b.date)}</td>
            <td><b>${esc(fmtTime12(b.start))}–${esc(fmtTime12(b.end))}</b><div class="muted small">${esc(E.durationLabel(b.start,b.end))}</div></td>
            <td><b>PHP ${Number(b.amount || E.price(b.start,b.end)).toLocaleString('en-US')}</b></td>
            <td>${esc(b.payment || 'GCash / Maya QR')}<div class="muted small">${b.paid ? 'Paid' : 'Payment to verify'}</div>${b.proof ? `<div style="margin-top:6px"><button class="btn btn--ghost btn--sm" type="button" data-act="proof-view" data-id="${b.id}">View proof</button></div>` : '<div class="muted small" style="margin-top:6px">No proof uploaded</div>'}</td>
            <td class="no-print"><div class="row"><button class="btn btn--solid btn--sm" data-act="booking-approve" data-id="${b.id}">Approve</button><button class="btn btn--ghost btn--sm" data-act="booking-reject" data-id="${b.id}" style="color:#d94a4a">Reject</button></div></td>
          </tr>`).join('')}</tbody></table></div>
        </div>` : ''}
        <div class="panel-card">
          <div class="card-top"><div><h2>Bookings</h2><p class="muted">${all.length} total booking${all.length===1?'':'s'}.</p></div>
            <div class="row no-print">
              <button class="btn btn--solid btn--sm" data-act="booking-add">+ Add booking</button>
              <button class="btn btn--ghost btn--sm" data-act="export-bookings">Export CSV</button>
              <button class="btn btn--ghost btn--sm" data-act="backup">Backup JSON</button>
              <button class="btn btn--ghost btn--sm" data-act="restore">Restore</button>
              <button class="btn btn--ghost btn--sm" data-act="publish">Publish audience file</button>
              ${auth.required ? '<button class="btn btn--ghost btn--sm" data-act="lock-organizer">Lock organizer</button>' : ''}
            </div></div>
          ${all.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Court</th><th>Event</th><th>Notes</th><th>Status</th><th class="no-print">Actions</th></tr></thead><tbody>${all.map(b=>`<tr class="${E.status(b, now)}${conflicts.has(b.id)?' conflict':''}">
            <td>${esc(b.date)}</td><td><b>${esc(b.start)}–${esc(b.end)}</b><div class="muted small">${esc(E.durationLabel(b.start,b.end))}${E.price(b.start,b.end)?' · '+esc(E.priceLabel(b.start,b.end)):''}</div></td><td>${esc(b.court)}</td><td><b>${esc(b.title||'Court booking')}</b>${b.ticket?`<div class="muted small">${esc(b.ticket)}${b.phone?' · '+esc(b.phone):''}${b.paid?' · Paid':''}</div>`:''}${b.proof?`<div style="margin-top:6px"><button class="btn btn--ghost btn--sm" type="button" data-act="proof-view" data-id="${b.id}">View proof</button></div>`:''}${conflicts.has(b.id)?'<div style="color:#d94a4a;font-size:12px;font-weight:700">Conflict</div>':''}</td><td class="muted">${esc(b.notes||'')}</td><td>${b.approved === false ? '<span class="pill upcoming">Pending approval</span>' : statusPill(b, now)}</td>
            <td class="no-print"><div class="row"><button class="btn btn--ghost btn--sm" data-act="booking-edit" data-id="${b.id}">Edit</button><button class="btn btn--ghost btn--sm" data-act="booking-del" data-id="${b.id}" style="color:#d94a4a">Delete</button></div></td>
          </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No bookings yet. Add one to get started.</div>'}
        </div>
      </div>`;
    $('contactForm').onsubmit = e => { e.preventDefault(); const f = formData($('contactForm')); const fb = String(f.facebook || '').trim(); if (fb && !/^https:\/\//i.test(fb)) { toast('Facebook page URL must start with https://', true); return; } commit('Save settings', () => { state.contact.facebook = fb; state.contact.qr = String(f.qr || '').trim() || 'qrpayment.jpeg'; state.tagline = String(f.tagline || '').trim() || 'Court Schedule & Bookings'; }); toast('Settings saved.'); };
  }

  function renderOrganizerLock() {
    $('view-organizer').innerHTML = `<div class="page-wrap"><div class="page-head"><span class="eyebrow"><span class="dot"></span>Organizer</span><h1>Organizer access</h1><p>Enter the organizer passcode to add or change bookings.</p></div><div class="panel-card" style="max-width:520px"><form id="passForm"><div class="field"><label for="passInput">Passcode</label><input id="passInput" type="password" autocomplete="current-password" required></div><div class="row end" style="margin-top:14px"><button class="btn btn--solid" type="submit">Unlock organizer</button></div></form></div></div>`;
    $('passForm').onsubmit = async e => { e.preventDefault(); const code=$('passInput').value; if(!code) return; const ok = await verifyPass(code); if (!ok) { toast('Wrong passcode.', true); return; } auth.code = code; cloud.error = false; try { localStorage.setItem(PASS_KEY, code); } catch (err) {} render(); toast('Organizer unlocked.'); };
  }

  function goHome(scrollTo) {
    VIEW.page = 'home';
    render();
    if (scrollTo) {
      requestAnimationFrame(() => { const el = document.getElementById(scrollTo); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  document.addEventListener('click', async e => {
    const modalBtn = e.target.closest('[data-modal]');
    if (modalBtn) { const a = modalBtn.dataset.modal; if (a==='close'||a==='cancel') closeModal(false); else if (a==='confirm') closeModal(true); return; }
    if (e.target.id === 'qrLight' || e.target.closest('#qrLightClose')) { closeQr(); return; }
    if (e.target.id === 'modalBg' && !e.target.closest('.modal')) { closeModal(false); return; }

    const nav = e.target.closest('[data-nav]');
    if (nav) {
      e.preventDefault();
      const page = nav.dataset.nav;
      $('mobileMenu').classList.remove('open');
      if (page === 'home') { goHome(); return; }
      if (page === 'dates') { VIEW.page = 'dates'; ui.date = ui.date || todayISO(); render(); window.scrollTo({top:0,behavior:'smooth'}); return; }
      if (page === 'organizer') { VIEW.page = 'organizer'; render(); window.scrollTo({top:0,behavior:'smooth'}); return; }
    }

    const sc = e.target.closest('[data-scroll]');
    if (sc) {
      e.preventDefault();
      const target = sc.dataset.scroll;
      $('mobileMenu').classList.remove('open');
      if (target === 'book') { goHome('book'); return; }
      goHome(target);
      return;
    }

    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    switch (act) {
      case 'menu': { const m = $('mobileMenu'); m.classList.toggle('open'); b.setAttribute('aria-expanded', m.classList.contains('open') ? 'true' : 'false'); break; }
      case 'book-now': bookModal(); break;
      case 'contact': contactModal(state.bookings.find(x => x.id === id) || null); break;
      case 'book-court': bookModal({ court: b.dataset.court || '' }); break;
      case 'open-contact': bookModal({ court: b.dataset.court || '', date: b.dataset.date || '', start: b.dataset.start || '', end: b.dataset.end || '' }); break;
      case 'full-live': setLiveFull(!ui.liveFull); break;
      case 'full-day': { const dir = Number(b.dataset.dir); ui.fullDate = dir ? shiftISO(ui.fullDate || todayISO(), dir) : todayISO(); render(); break; }
      case 'sched-day': { const dir = Number(b.dataset.dir); ui.fullDate = dir ? shiftISO(ui.fullDate || todayISO(), dir) : todayISO(); render(); break; }
      case 'find-court': {
        const d = $('findDate').value || todayISO();
        ui.fullDate = d;
        render();
        const note = $('findNote');
        const dayList = publicBookings().filter(x => x.date === d);
        const when = ui.when;
        let msg = `Showing availability for ${fmtDateLong(d)}.`;
        if (dayList.length) msg += ` ${dayList.length} booking${dayList.length===1?'':'s'} on this date.`; else msg += ' No bookings yet on this date.';
        if (when !== 'any') msg += ` (${when} filter selected)`;
        note.textContent = msg;
        document.getElementById('public-schedule').scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'pick-date': ui.date = b.dataset.date || ''; render(); break;
      case 'photo': photoModal(b.dataset.src || '', b.querySelector('img')?.alt || 'Sideout Picklehub'); break;
      case 'qr-view': openQr(b.dataset.src || ''); break;
      case 'photo-prev': photoStep(-1); break;
      case 'photo-next': photoStep(1); break;
      case 'print': window.print(); break;
      case 'booking-add': bookingModal(null); break;
      case 'booking-edit': bookingModal(state.bookings.find(x => x.id === id)); break;
      case 'proof-view': {
          const pb = state.bookings.find(x => x.id === id);
          if (!pb || !pb.proof) { toast('No proof of payment attached.', true); break; }
          const isImg = /^image\//.test(pb.proofType) || /^data:image\//.test(pb.proof);
          openModal('<div class="modal-head"><div><span class="eyebrow"><span class="dot"></span>Payment proof</span><h2>' + esc(pb.name || pb.title || 'Booking') + '</h2></div><button class="btn btn--ghost btn--sm" data-modal="close" aria-label="Close"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
            '<div class="proof-view">' + (isImg ? '<img src="' + esc(pb.proof) + '" alt="Proof of payment" class="proof-view__img">' : '<div class="proof-doc" style="padding:28px">PDF proof attached</div>') +
              '<div class="proof-view__meta"><b>' + esc(pb.proofName || 'Proof of payment') + '</b><span class="muted small">' + esc(pb.ticket || '') + '</span></div>' +
            '</div>' +
            '<div class="row end" style="margin-top:14px"><a class="btn btn--ghost btn--sm" href="' + esc(pb.proof) + '" download="' + esc(pb.proofName || ('proof-' + (pb.ticket || pb.id))) + '">Download</a><button class="btn btn--solid btn--sm" data-modal="close">Close</button></div>');
          break;
        }
        case 'booking-approve': {
        const x = state.bookings.find(v => v.id === id); if (!x) return;
        const hadEmail = !!x.email;
        commit('Approve booking', () => { state.bookings = state.bookings.map(v => v.id === id ? Object.assign({}, v, { approved: true, paid: (v.submitted && !v.paid) ? true : v.paid }) : v); });
        if (cloud.on && hadEmail) {
          await syncState();
          await sendApprovalEmail(id);
        } else {
          toast(cloud.on ? 'Booking approved. No email address on this booking.' : 'Booking approved.');
        }
        break;
      }
      case 'booking-reject': {
        const x = state.bookings.find(v => v.id === id); if (!x) return;
        if (!(await ask('Reject booking?', 'Reject <b>' + esc(x.ticket || x.title || 'this booking') + '</b> and free the slot?', 'Reject'))) return;
        commit('Reject booking', () => { state.bookings = state.bookings.filter(v => v.id !== id); });
        toast('Booking rejected.');
        break;
      }
      case 'booking-del': { const x = state.bookings.find(v => v.id === id); if (!(await ask('Remove booking?', 'Remove <b>' + esc((x?x.court:'') + ' ' + (x?x.start:'') + '–' + (x?x.end:'')) + '</b>?', 'Remove'))) return; commit('Remove booking', () => { state.bookings = state.bookings.filter(v => v.id !== id); }); break; }
      case 'export-bookings': exportBookingsCSV(); break;
      case 'backup': download('sideout-schedule-backup-' + todayISO() + '.json', JSON.stringify(state, null, 2), 'application/json'); break;
      case 'restore': restoreModal(); break;
      case 'publish': publishBoard(); break;
      case 'lock-organizer': { auth.code=''; try{localStorage.removeItem(PASS_KEY);}catch(e){} render(); toast('Organizer locked.'); break; }
      case 'undo': { if (!undoStack.length) return; const u = undoStack.pop(); state = u.snap; state.updatedAt = Date.now(); save(); render(); toast('Undid: ' + u.label); break; }
    }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'schSearch') { ui.search = e.target.value; render(); const s=$('schSearch'); if(s){ s.focus(); s.setSelectionRange(s.value.length,s.value.length);} }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'schDate') { ui.date = e.target.value; render(); }
    if (e.target.id === 'schCourt') { ui.court = e.target.value; render(); }
    if (e.target.id === 'schPast') { ui.showPast = e.target.checked; render(); }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('qrLight') && $('qrLight').classList.contains('open')) { closeQr(); return; }
      if ($('modalBg').classList.contains('open')) { closeModal(false); return; }
      if (ui.liveFull && !document.fullscreenElement) setLiveFull(false);
    }
    if ($('modalBg').classList.contains('open') && photoIndex >= 0) {
      if (e.key === 'ArrowLeft') { photoStep(-1); return; }
      if (e.key === 'ArrowRight') { photoStep(1); return; }
    }
  });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && ui.liveFull) { ui.liveFull = false; document.body.classList.remove('fs-open'); $('view-fullscreen').hidden = true; render(); } });

  document.addEventListener('click', e => {
    const chip = e.target.closest('.chip[data-when]');
    if (chip) { document.querySelectorAll('.chip[data-when]').forEach(c=>c.classList.toggle('on', c===chip)); ui.when = chip.dataset.when; }
  });

  function init() {
    state = loadState();
    ui.fullDate = todayISO();
    ui.date = todayISO();
    const fd = $('findDate');
    if (fd) { fd.value = todayISO(); fd.min = todayISO(); }
    render();
    initCloud().then(() => { if (cloud.on) checkPendingPayment(); });
    setInterval(() => { updateSyncPill(); renderHomeSchedule(); renderCourtCards(); if (ui.liveFull) renderFullBoard(); if (VIEW.page === 'dates') renderDates(); const sc=$('scheduleClock'); if(sc) sc.textContent = new Date().toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}); }, 15000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();



