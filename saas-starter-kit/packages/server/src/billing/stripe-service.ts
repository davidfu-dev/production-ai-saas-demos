import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import type { AppConfig } from '../config.js';
import type { DataStore, UserRecord } from '../db/store.js';

export type SimulatedEventType = 'checkout.session.completed' | 'invoice.payment_failed' | 'customer.subscription.deleted';

export interface WebhookResult {
  httpStatus: 200 | 400;
  responseBody: { received: true; duplicate?: true; eventId: string } | { error: string; code: 'INVALID_SIGNATURE' };
}

export interface SignedTestEvent {
  eventId: string;
  payload: string;
  signature: string;
}

export function createStripeService(config: AppConfig, store: DataStore) {
  const stripe = new Stripe(config.stripeSecretKey || 'unconfigured', { apiVersion: '2025-02-24.acacia' });

  async function createCheckoutSession(user: UserRecord): Promise<Stripe.Checkout.Session> {
    if (!config.stripeSecretKey) throw new Error('Stripe checkout is not configured. Set STRIPE_SECRET_KEY.');
    return stripe.checkout.sessions.create({
      mode: 'subscription',
      client_reference_id: user.id,
      metadata: { userId: user.id },
      customer: user.stripeCustomerId || undefined,
      customer_email: user.stripeCustomerId ? undefined : user.email,
      line_items: [{ price: config.stripePriceIdPro, quantity: 1 }],
      success_url: `${config.appUrl}/?checkout=success`,
      cancel_url: `${config.appUrl}/?checkout=cancel`,
    });
  }

  async function processWebhook(rawBody: Buffer | string, signature: string | undefined): Promise<WebhookResult> {
    let event: Stripe.Event;
    try {
      if (!signature || !config.stripeWebhookSecret) throw new Error('Missing webhook signature or secret');
      event = stripe.webhooks.constructEvent(rawBody, signature, config.stripeWebhookSecret);
    } catch {
      return { httpStatus: 400, responseBody: { error: 'Invalid Stripe webhook signature', code: 'INVALID_SIGNATURE' } };
    }

    const customer = 'customer' in event.data.object ? event.data.object.customer : null;
    const customerId = typeof customer === 'string' ? customer : customer?.id || null;
    const session = event.type === 'checkout.session.completed' ? event.data.object as Stripe.Checkout.Session : null;
    const metadata = 'metadata' in event.data.object ? event.data.object.metadata : null;
    const userId = metadata?.userId || session?.client_reference_id || null;
    const user = userId ? await store.findUserById(userId) : customerId ? await store.findUserByStripeCustomer(customerId) : null;
    const claimed = await store.claimStripeEvent({
      eventId: event.id,
      eventType: event.type,
      status: 'processed',
      userId: user?.id || null,
      summary: 'claimed',
      processedAt: new Date().toISOString(),
    });
    if (!claimed) return { httpStatus: 200, responseBody: { received: true, duplicate: true, eventId: event.id } };

    try {
      let summary = 'ignored';
      if (user && session) {
        await store.updateUserBilling(user.id, { stripeCustomerId: customerId, plan: 'pro', subscriptionStatus: 'active' });
        summary = 'subscription active';
      } else if (user && event.type === 'invoice.payment_failed') {
        await store.updateUserBilling(user.id, { subscriptionStatus: 'past_due' });
        summary = 'payment failed';
      } else if (user && event.type === 'customer.subscription.deleted') {
        await store.updateUserBilling(user.id, { plan: 'free', subscriptionStatus: 'canceled' });
        summary = 'subscription canceled';
      }
      await store.markStripeEventStatus(event.id, 'processed', summary);
      if (user && summary !== 'ignored') {
        await store.addAuditLog({ userId: user.id, action: event.type, detail: summary });
      }
    } catch (error) {
      await store.markStripeEventStatus(event.id, 'failed', error instanceof Error ? error.message : 'Webhook processing failed');
      throw error;
    }
    return { httpStatus: 200, responseBody: { received: true, eventId: event.id } };
  }

  function buildSignedTestEvent(eventType: SimulatedEventType, user: UserRecord, eventId = `evt_sim_${randomUUID()}`): SignedTestEvent {
    const object = eventType === 'checkout.session.completed'
      ? { id: `cs_sim_${randomUUID()}`, object: 'checkout.session', mode: 'subscription', client_reference_id: user.id, metadata: { userId: user.id }, customer: user.stripeCustomerId || `cus_sim_${user.id}` }
      : eventType === 'invoice.payment_failed'
        ? { id: `in_sim_${randomUUID()}`, object: 'invoice', customer: user.stripeCustomerId, metadata: { userId: user.id } }
        : { id: `sub_sim_${randomUUID()}`, object: 'subscription', customer: user.stripeCustomerId, metadata: { userId: user.id } };
    const payload = JSON.stringify({ id: eventId, object: 'event', type: eventType, data: { object }, created: Math.floor(Date.now() / 1000), livemode: false });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: config.stripeWebhookSecret });
    return { eventId, payload, signature };
  }

  return { createCheckoutSession, processWebhook, buildSignedTestEvent };
}
