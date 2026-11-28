import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { loadConfig, ConfigError } from '../src/config.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { clearSessionCookie, sessionCookie, signSessionToken, verifySessionToken } from '../src/auth/session.js';
import { createSlidingWindowLimiter, redactSecrets, securityHeaders } from '../src/middleware/security.js';
import { MemoryStore } from '../src/db/memory-store.js';

test('production config fails fast without a strong secret and database URL', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'change-me'.padEnd(32, 'x'), DATABASE_URL: 'postgres://localhost/test' }), ConfigError);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32) }), /DATABASE_URL/);
  const config = loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://localhost/test' });
  assert.equal(config.enableDemoOauth, false);
  assert.equal(config.enableWebhookSimulator, false);
  assert.equal(config.stripeWebhookSecret, '');
  assert.equal(loadConfig({ NODE_ENV: 'test' }).sessionSecret.length, 64);
});

test('password hashes use unique salts and reject wrong or malformed values', () => {
  const first = hashPassword('correct horse battery staple');
  const second = hashPassword('correct horse battery staple');
  assert.match(first, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.notEqual(first, second);
  assert.equal(verifyPassword('correct horse battery staple', first), true);
  assert.equal(verifyPassword('wrong', first), false);
  assert.equal(verifyPassword('correct horse battery staple', 'broken'), false);
});

test('sessions reject tampering and expiry and use secure production cookies', () => {
  const secret = 'secret'.repeat(8);
  const token = signSessionToken({ uid: 'user-1', role: 'member', exp: Date.now() + 60_000 }, secret);
  assert.equal(verifySessionToken(token, secret)?.uid, 'user-1');
  assert.equal(verifySessionToken(`${token.slice(0, -1)}x`, secret), null);
  assert.equal(verifySessionToken(token, 'different-secret'), null);
  const expired = signSessionToken({ uid: 'user-1', role: 'member', exp: Date.now() - 1 }, secret);
  assert.equal(verifySessionToken(expired, secret), null);
  assert.match(sessionCookie(token, 'production'), /HttpOnly; Path=\/; SameSite=Lax; Max-Age=604800; Secure$/);
  assert.doesNotMatch(sessionCookie(token, 'development'), /Secure/);
  assert.match(clearSessionCookie('production'), /Max-Age=0; Secure$/);
});

test('memory store claims a Stripe event only once', async () => {
  const store = new MemoryStore();
  const record = { eventId: 'evt_1', eventType: 'checkout.session.completed', status: 'processed' as const, userId: null, summary: 'claimed', processedAt: new Date().toISOString() };
  assert.deepEqual(await Promise.all([store.claimStripeEvent(record), store.claimStripeEvent(record)]), [true, false]);
  await store.markStripeEventStatus('evt_1', 'failed', 'failed');
  assert.equal((await store.listStripeEvents())[0]?.summary, 'failed');
});

test('security headers and sliding window limit return 429 with Retry-After', async () => {
  const app = express();
  app.use(securityHeaders());
  app.use(createSlidingWindowLimiter({ windowMs: 60_000, max: 2, message: 'Too many requests' }));
  app.get('/', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/`;
  const first = await fetch(url);
  const second = await fetch(url);
  const third = await fetch(url);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 429);
  assert.equal(third.headers.get('retry-after'), '60');
  assert.equal(third.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(third.headers.get('x-frame-options'), 'DENY');
  assert.equal(third.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(third.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.deepEqual(await third.json(), { error: 'Too many requests' });
});

test('secret redaction masks Stripe keys, webhook secrets, and bearer tokens', () => {
  const input = 'sk_test_ABC123 sk_live_DEF456 whsec_GHI789 Bearer token.value';
  const redacted = redactSecrets(input);
  assert.equal(redacted, '[REDACTED] [REDACTED] [REDACTED] Bearer [REDACTED]');
});
