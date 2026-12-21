import test from 'node:test';
import assert from 'node:assert/strict';
import { nextScheduleRun } from '../server/scheduler';

test('定时计划的下次触发时间按每天、工作日、每周与间隔计算', () => {
  const fridayMorning = new Date(2026, 11, 18, 10, 0, 0);
  const dailyLater = new Date(nextScheduleRun({ type: 'daily', time: '11:00' }, fridayMorning));
  assert.equal(dailyLater.getDate(), 18);
  assert.equal(dailyLater.getHours(), 11);
  const dailyTomorrow = new Date(nextScheduleRun({ type: 'daily', time: '09:00' }, fridayMorning));
  assert.equal(dailyTomorrow.getDate(), 19);
  assert.equal(dailyTomorrow.getHours(), 9);
  const weekdayNext = new Date(nextScheduleRun({ type: 'weekdays', time: '09:00' }, fridayMorning));
  assert.equal(weekdayNext.getDay(), 1);
  assert.equal(weekdayNext.getDate(), 21);
  assert.equal(weekdayNext.getHours(), 9);
  const weeklyNext = new Date(nextScheduleRun({ type: 'weekly', weekday: 1, time: '08:30' }, fridayMorning));
  assert.equal(weeklyNext.getDay(), 1);
  assert.equal(weeklyNext.getDate(), 21);
  assert.equal(weeklyNext.getHours(), 8);
  assert.equal(weeklyNext.getMinutes(), 30);
  const intervalNext = new Date(nextScheduleRun({ type: 'interval', intervalHours: 4 }, fridayMorning));
  assert.equal(intervalNext.getTime() - fridayMorning.getTime(), 4 * 3_600_000);
});
