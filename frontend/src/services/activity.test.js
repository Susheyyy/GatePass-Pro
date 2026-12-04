import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyActivity, localDateKey } from './activity.js';

test('today includes prebooked entries and overnight exits without historical traffic', () => {
  const now = new Date(2026, 11, 4, 12);
  const yesterday = new Date(2026, 11, 3, 18).toISOString();
  const visitors = [
    { _id: 'prebooked', createdAt: yesterday, checkedInAt: new Date(2026, 11, 4, 8).toISOString(), status: 'Checked In' },
    { _id: 'overnight', createdAt: yesterday, checkedInAt: yesterday, checkedOutAt: new Date(2026, 11, 4, 9).toISOString(), status: 'Checked Out' },
    { _id: 'old', createdAt: yesterday, checkedInAt: yesterday, status: 'Checked In' },
    { _id: 'pending', createdAt: now.toISOString(), status: 'Pending' },
    { _id: 'invalid', createdAt: 'invalid', checkedInAt: null }
  ];
  const result = dailyActivity(visitors, now);
  assert.deepEqual(result.records.map(v => v._id), ['prebooked', 'overnight', 'pending']);
  assert.deepEqual(result.entries.map(v => v._id), ['prebooked']);
  assert.deepEqual(result.exits.map(v => v._id), ['overnight']);
  assert.deepEqual(result.buckets, [0, 0, 1, 0, 0, 0]);
});

test('day boundaries and filenames use the same local calendar date', () => {
  const date = new Date(2026, 11, 4, 0, 1);
  assert.equal(localDateKey(date), '2026-12-04');
  const result = dailyActivity([
    { _id: 'before', createdAt: new Date(2026, 11, 3, 23, 59).toISOString() },
    { _id: 'after', createdAt: new Date(2026, 11, 4, 0, 0).toISOString() }
  ], date);
  assert.deepEqual(result.created.map(v => v._id), ['after']);
  assert.equal(localDateKey('invalid'), null);
});
