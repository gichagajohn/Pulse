const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const stk = fs.readFileSync(path.join(root, 'supabase/functions/stk-push/index.ts'), 'utf8');
const status = fs.readFileSync(path.join(root, 'supabase/functions/check-status/index.ts'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'database/20261211_payment_attempt_locks.sql'), 'utf8');

test('STK initiation is authenticated, server-priced and guarded against duplicate prompts', () => {
  assert.match(stk, /\/auth\/v1\/user/);
  assert.match(stk, /const PLAN_AMOUNTS = \{ daily: 100, weekly: 500 \}/);
  assert.match(stk, /reserveAttemptLock\(userId, plan, amount, externalReference\)/);
  assert.match(stk, /findExistingPendingPayment\(userId\)/);
  assert.match(stk, /Do not pay again/);
  assert.match(stk, /providerCallStarted/);
  assert.match(stk, /safeToRetry/);
});

test('payment reconciliation verifies ownership and provider amount before activation', () => {
  assert.match(status, /authenticateUser\(req\)/);
  assert.match(status, /pending\.user_id !== user\.id/);
  assert.match(status, /body\.external_reference !== pending\.external_reference/);
  assert.match(status, /Number\(body\.amount\) !== Number\(pending\.amount\)/);
  assert.match(status, /activateSubscription\(pending, provider\)/);
  assert.match(status, /readSubscriptionByCheckout\(pending\.checkout_request_id\)/);
});

test('payment attempt locks are private to service-role functions', () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on table public\.payment_attempt_locks from public, anon, authenticated/i);
  assert.match(migration, /grant all on table public\.payment_attempt_locks to service_role/i);
  assert.match(migration, /external_reference text not null unique/i);
  assert.match(migration, /user_id uuid primary key/i);
});
