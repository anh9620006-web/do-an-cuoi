import assert from 'node:assert/strict';
import test from 'node:test';
import { compareLogsByReceivedAtDescending, logReceivedAtSort } from './log-ordering.js';

test('logs are ordered by server receipt time, newest first', () => {
  const rows = [
    { eventTime: '2026-11-26T09:10:00Z', receivedAt: '2026-11-26T09:20:00Z' },
    { eventTime: '2026-11-26T09:30:00Z', receivedAt: '2026-11-26T09:15:00Z' },
  ];

  const sorted = rows.sort(compareLogsByReceivedAtDescending);
  assert.equal(sorted[0].receivedAt, '2026-11-26T09:20:00Z');
  assert.equal(sorted[1].receivedAt, '2026-11-26T09:15:00Z');
  assert.deepEqual(logReceivedAtSort, { receivedAt: -1 });
});
