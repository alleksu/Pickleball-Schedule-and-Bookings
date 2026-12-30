(function (root) {
  'use strict';

  function uid(prefix) {
    return (prefix || 'x') + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function todayISO(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }

  function minutes(time) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '').trim());
    const h = m ? +m[1] : -1, mi = m ? +m[2] : -1;
    return m && mi < 60 && (h < 24 || (h === 24 && mi === 0)) ? h * 60 + mi : -1;
  }

  function duration(start, end) {
    const s = minutes(start), e = minutes(end);
    return s < 0 || e <= s ? 0 : e - s;
  }

  function durationLabel(start, end) {
    const m = duration(start, end);
    if (!m) return '';
    const h = Math.floor(m / 60), r = m % 60;
    if (h && r) return h + ' hr ' + r + ' min';
    if (h) return h + (h === 1 ? ' hr' : ' hrs');
    return r + ' min';
  }

  // Rates per hour in PHP. Slots before 16:00 use the day rate. Slots from 16:00 use the night rate.
  const RATES = { day: 300, night: 350, dayEnd: 16 * 60 };

  function price(start, end) {
    const s = minutes(start), e = minutes(end);
    if (s < 0 || e <= s) return 0;
    const cut = Math.min(Math.max(RATES.dayEnd, s), e);
    const dayMin = cut - s, nightMin = e - cut;
    return Math.round(dayMin / 60 * RATES.day + nightMin / 60 * RATES.night);
  }

  function priceLabel(start, end) {
    const p = price(start, end);
    return p ? 'PHP ' + p.toLocaleString('en-US') : '';
  }

  function sortBookings(list) {
    return (list || []).slice().sort((a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      String(a.court || '').toLowerCase().localeCompare(String(b.court || '').toLowerCase(), undefined, { numeric: true }) ||
      minutes(a.start) - minutes(b.start) ||
      String(a.title || '').localeCompare(String(b.title || ''))
    );
  }

  function bookingConflict(list, b) {
    const s = minutes(b.start), e = minutes(b.end);
    if (s < 0 || e <= s) return null;
    return (list || []).find(x => x.id !== b.id &&
      String(x.date || '') === String(b.date || '') &&
      String(x.court || '').trim().toLowerCase() === String(b.court || '').trim().toLowerCase() &&
      minutes(x.start) < e && s < minutes(x.end)) || null;
  }

  function status(b, now) {
    const d = now || new Date();
    const today = todayISO(d);
    const date = String(b.date || '');
    const cur = d.getHours() * 60 + d.getMinutes();
    const s = minutes(b.start), e = minutes(b.end);
    if (date < today) return 'past';
    if (date > today) return 'upcoming';
    if (s < 0 || e <= s) return 'upcoming';
    if (cur >= s && cur < e) return 'now';
    if (cur >= e) return 'past';
    return 'upcoming';
  }

  function nextBooking(list, now) {
    const upcoming = sortBookings(list).find(b => status(b, now) === 'upcoming');
    return upcoming || sortBookings(list).find(b => status(b, now) === 'now') || null;
  }

  function groupByDate(list) {
    const out = [];
    sortBookings(list).forEach(b => {
      const key = String(b.date || 'Undated');
      let g = out.find(x => x.date === key);
      if (!g) { g = { date: key, items: [] }; out.push(g); }
      g.items.push(b);
    });
    return out;
  }

  const Engine = { uid, clone, esc, todayISO, minutes, duration, durationLabel, price, priceLabel, RATES, sortBookings, bookingConflict, status, nextBooking, groupByDate };
  root.SP = root.SP || {};
  root.SP.Engine = Engine;
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
