import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { createStripeService } from '../src/billing/stripe-service.js';
import { loadConfig } from '../src/config.js';
import { MemoryStore } from '../src/db/memory-store.js';

test('signed raw webhooks apply each lifecycle transition once and reject invalid signatures', async () => {
  const config = loadConfig({ NODE_ENV: 'test' });
  const store = new MemoryStore();
  const user = await store.createUser({ email: 'stripe@example.com', name: 'Stripe', passwordHash: null, role: 'member', oauthProvider: null, oauthSubject: null, stripeCustomerId: 'cus_test_user', plan: 'free', subscriptionStatus: 'inactive' });
  const service = createStripeService(config, store);
  const app = express();
  app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const result = await service.processWebhook(req.body as Buffer, req.header('Stripe-Signature'));
    res.status(result.httpStatus).json(result.responseBody);
  });
  app.use(express.json());
  const server = app.listen(0);
  after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/webhook`;
  const send = async (payload: string, signature?: string) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(signature ? { 'Stripe-Signature': signature } : {}) }, body: payload });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };

  const checkout = service.buildSignedTestEvent('checkout.session.completed', user, 'evt_checkout');
  assert.deepEqual(await send(checkout.payload, checkout.signature), { status: 200, body: { received: true, eventId: checkout.eventId } });
  assert.equal((await store.findUserById(user.id))?.plan, 'pro');
  assert.equal((await store.findUserById(user.id))?.subscriptionStatus, 'active');
  assert.equal((await store.listAuditLogsByUser(user.id)).length, 1);
  assert.deepEqual(await send(checkout.payload, checkout.signature), { status: 200, body: { received: true, duplicate: true, eventId: checkout.eventId } });
  assert.equal((await store.listAuditLogsByUser(user.id)).length, 1);
  assert.equal((await store.listStripeEvents()).length, 1);

  const failed = service.buildSignedTestEvent('invoice.payment_failed', user, 'evt_failed');
  assert.equal((await send(failed.payload, failed.signature)).status, 200);
  assert.equal((await store.findUserById(user.id))?.subscriptionStatus, 'past_due');
  assert.equal((await store.findUserById(user.id))?.plan, 'pro');
  const deleted = service.buildSignedTestEvent('customer.subscription.deleted', user, 'evt_deleted');
  assert.equal((await send(deleted.payload, deleted.signature)).status, 200);
  assert.equal((await store.findUserById(user.id))?.subscriptionStatus, 'canceled');
  assert.equal((await store.findUserById(user.id))?.plan, 'free');
  assert.equal((await store.listAuditLogsByUser(user.id)).length, 3);

  const tampered = service.buildSignedTestEvent('checkout.session.completed', user, 'evt_tampered');
  assert.deepEqual(await send(tampered.payload.replace('evt_tampered', 'evt_changed'), tampered.signature), { status: 400, body: { error: 'Invalid Stripe webhook signature', code: 'INVALID_SIGNATURE' } });
  assert.deepEqual(await send(tampered.payload), { status: 400, body: { error: 'Invalid Stripe webhook signature', code: 'INVALID_SIGNATURE' } });
  assert.equal((await store.listStripeEvents()).length, 3);
  assert.equal((await store.listAuditLogsByUser(user.id)).length, 3);
});
