const test = require('node:test');
const assert = require('node:assert/strict');
const { grantPeriod } = require('../src/admin/plan-grant');

const DAY = 86400000;
const now = new Date('2027-01-10T09:00:00.000Z');
const charge = (planCode, startDays, endDays) => ({ id: planCode + endDays, planCode, amountKobo: 500000, durationDays: endDays - startDays,
  periodStart: new Date(now.getTime() + startDays * DAY), periodEnd: new Date(now.getTime() + endDays * DAY) });

test('nothing running: the granted plan starts now', () => {
  const period = grantPeriod('growth', 30, [], now);
  assert.deepEqual([period.ok, period.start.toISOString(), period.end.toISOString(), period.extends], [true, now.toISOString(), '2027-02-09T09:00:00.000Z', false]);
});
test('an ended plan does not count as running', () => {
  const period = grantPeriod('starter', 7, [charge('enterprise_annual', -400, -35)], now);
  assert.deepEqual([period.ok, period.start.toISOString(), period.extends], [true, now.toISOString(), false]);
});
test('the same plan running: the grant is added after everything already paid for or queued', () => {
  const period = grantPeriod('growth', 15, [charge('growth_monthly', -10, 20), charge('growth_quarterly', 20, 110)], now);
  assert.deepEqual([period.ok, period.start.getTime() - now.getTime(), period.end.getTime() - period.start.getTime(), period.extends], [true, 110 * DAY, 15 * DAY, true]);
});
test('a different plan running or queued, higher or lower: refused, naming the date it runs to', () => {
  for (const running of [[charge('starter_monthly', -5, 25)], [charge('enterprise_annual', -5, 360)], [charge('growth_monthly', -5, 25), charge('business_monthly', 25, 55)], [charge('monthly', -5, 25)]]) {
    const period = grantPeriod('growth', 30, running, now);
    assert.equal(period.ok, false);
    assert.match(period.problem, /different plan running until \d{1,2} \w{3} 20\d\d\./);
  }
});
test('dates in messages are Lagos calendar days, not UTC ones', () => {
  // 23:30 UTC on 4 Feb is already 5 Feb in Lagos.
  const lateEvening = new Date('2027-01-05T23:30:00.000Z');
  const running = [{ id: 'x', planCode: 'starter_monthly', amountKobo: 200000, durationDays: 30, periodStart: lateEvening, periodEnd: new Date('2027-02-04T23:30:00.000Z') }];
  assert.match(grantPeriod('growth', 30, running, lateEvening).problem, /until 5 Feb 2027\./);
});
