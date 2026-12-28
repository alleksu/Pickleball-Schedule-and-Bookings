const E = require('./engine.js');

let passed = 0, failed = 0;
function check(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}

const b1 = { id: 'b1', date: '2026-12-27', court: 'Court 1', start: '09:00', end: '10:00', title: 'Match A' };
const overlap = { id: 'b2', date: '2026-12-27', court: 'court 1', start: '09:30', end: '10:30', title: 'Match B' };
const backToBack = { id: 'b3', date: '2026-12-27', court: 'Court 1', start: '10:00', end: '11:00', title: 'Match C' };
const otherCourt = { id: 'b4', date: '2026-12-27', court: 'Court 2', start: '09:30', end: '10:30', title: 'Match D' };
const future = { id: 'b5', date: '2026-12-28', court: 'Court 1', start: '09:30', end: '10:30', title: 'Match E' };
const list = [b1, overlap, backToBack, otherCourt, future];

check(E.bookingConflict(list, overlap).id === 'b1', 'overlapping same-court booking detected');
check(E.bookingConflict([b1, backToBack, otherCourt, future], backToBack) === null, 'back-to-back bookings do not conflict');
check(E.bookingConflict(list, otherCourt) === null, 'different court does not conflict');
check(E.bookingConflict(list, future) === null, 'different date does not conflict');
check(E.bookingConflict(list, Object.assign({}, b1, { end: '08:00' })) === null, 'invalid time range has no conflict');

const sorted = E.sortBookings(list);
check(sorted[0].id === 'b1' && sorted.at(-1).id === 'b5', 'bookings sort by date, court, start');

const groups = E.groupByDate(list);
check(groups.length === 2 && groups[0].date === '2026-12-27' && groups[0].items.length === 4, 'bookings group by date');

const now = new Date(2026, 11, 27, 9, 30);
check(E.status(b1, now) === 'now', 'current booking marked now');
check(E.status(backToBack, now) === 'upcoming', 'later booking marked upcoming');
check(E.status(future, now) === 'upcoming', 'future date marked upcoming');
check(E.status(b1, new Date(2026, 11, 27, 10, 0)) === 'past', 'finished booking marked past');
check(E.status(b1, new Date(2026, 11, 26, 9, 30)) === 'upcoming', 'booking tomorrow marked upcoming');
check(E.nextBooking(list, now).id === 'b3', 'next booking resolves next upcoming after current');
check(E.nextBooking([b1], new Date(2026, 11, 27, 11, 0)) === null, 'no next booking when all past');
check(E.minutes('09:30') === 570 && E.minutes('25:00') === -1, 'time parsing');
check(E.durationLabel('09:00', '10:00') === '1 hr' && E.durationLabel('09:00', '11:00') === '2 hrs', 'duration in hours');
check(E.durationLabel('09:00', '10:30') === '1 hr 30 min' && E.durationLabel('09:15', '09:45') === '30 min', 'duration with minutes');
check(E.durationLabel('10:00', '09:00') === '' && E.durationLabel('bad', '10:00') === '', 'invalid range has no duration');
check(E.price('09:00', '10:00') === 300, 'day rate is PHP 300 per hour');
check(E.price('17:00', '18:00') === 350 && E.price('23:00', '23:59') === 344, 'night rate is PHP 350 per hour');
check(E.price('15:00', '17:00') === 650, 'slot across 16:00 splits day and night rates');
check(E.priceLabel('09:00', '11:00') === 'PHP 600' && E.priceLabel('bad', '10:00') === '', 'price label');
check(E.esc('<b>"x"</b>') === '&lt;b&gt;&quot;x&quot;&lt;/b&gt;', 'HTML escaping');
check(E.uid('b').startsWith('b_'), 'uid prefix');

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
