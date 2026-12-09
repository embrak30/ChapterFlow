import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsReviewReminder } from './reviewer-reminders.ts';
test('remind only invited reviewers without a submitted review', () => {
  const pending = { status: 'assigned', notified_at: '2026-11-20', peer_reviews: [] };
  assert.equal(needsReviewReminder(pending), true);
  assert.equal(needsReviewReminder({ ...pending, notified_at: null }), false);
  assert.equal(needsReviewReminder({ ...pending, status: 'completed' }), false);
  assert.equal(needsReviewReminder({ ...pending, peer_reviews: [{}] }), false);
});
