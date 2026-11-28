import { Router, type RequestHandler } from 'express';
import type { createStripeService, SimulatedEventType } from '../billing/stripe-service.js';
import type { AppConfig } from '../config.js';
import type { DataStore } from '../db/store.js';
import { requireAuth } from '../middleware/auth.js';
import { redactSecrets } from '../middleware/security.js';

export type StripeService = ReturnType<typeof createStripeService>;

const SIMULATED_EVENT_TYPES: SimulatedEventType[] = [
  'checkout.session.completed',
  'invoice.payment_failed',
  'customer.subscription.deleted',
];

function isSimulatedEventType(value: unknown): value is SimulatedEventType {
  return typeof value === 'string' && (SIMULATED_EVENT_TYPES as string[]).includes(value);
}

function tamperSignature(signature: string): string {
  return signature.replace(/v1=([0-9a-f]+)/, (_match, hex: string) => `v1=${hex.split('').reverse().join('')}`);
}

/**
 * Raw-body Stripe webhook handler. Must be mounted with express.raw({ type: 'application/json' })
 * BEFORE express.json() so the signature is verified against the untouched payload bytes.
 */
export function createStripeWebhookHandler(stripeService: StripeService): RequestHandler {
  return (req, res, next) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : '');
    void stripeService.processWebhook(rawBody, req.header('Stripe-Signature'))
      .then(result => { res.status(result.httpStatus).json(result.responseBody); })
      .catch(next);
  };
}

export function createBillingRouter(config: AppConfig, store: DataStore, stripeService: StripeService): Router {
  const router = Router();
  const auth = requireAuth(config, store);

  router.get('/status', auth, async (req, res, next) => {
    try {
      const user = req.user!;
      const [recentEvents, auditLogs] = await Promise.all([
        store.listStripeEventsByUser(user.id, 10),
        store.listAuditLogsByUser(user.id, 10),
      ]);
      res.status(200).json({
        plan: user.plan,
        subscriptionStatus: user.subscriptionStatus,
        stripeCustomerId: user.stripeCustomerId,
        stripeConfigured: Boolean(config.stripeSecretKey),
        webhookSimulatorEnabled: config.enableWebhookSimulator,
        recentEvents,
        auditLogs,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/checkout', auth, async (req, res, next) => {
    try {
      if (!config.stripeSecretKey) {
        res.status(501).json({
          error: 'Stripe checkout is not configured',
          code: 'STRIPE_NOT_CONFIGURED',
          hint: 'Set STRIPE_SECRET_KEY (test mode) and STRIPE_PRICE_ID_PRO, then restart the server.',
        });
        return;
      }
      const session = await stripeService.createCheckoutSession(req.user!);
      await store.addAuditLog({ userId: req.user!.id, action: 'billing.checkout', detail: `Created Stripe Checkout Session ${session.id}` });
      res.status(200).json({ checkoutUrl: session.url, sessionId: session.id });
    } catch (error) {
      next(error);
    }
  });

  router.post('/simulate-webhook', auth, async (req, res, next) => {
    try {
      if (!config.enableWebhookSimulator) {
        res.status(403).json({ error: 'Webhook simulator is disabled', code: 'WEBHOOK_SIMULATOR_DISABLED' });
        return;
      }
      const eventType = req.body?.eventType;
      if (!isSimulatedEventType(eventType)) {
        res.status(400).json({ error: 'Unsupported eventType', code: 'INVALID_EVENT_TYPE', allowed: SIMULATED_EVENT_TYPES });
        return;
      }
      const requestedEventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      const signed = stripeService.buildSignedTestEvent(eventType, req.user!, requestedEventId || undefined);
      const signatureHeader = req.body?.tamperSignature === true ? tamperSignature(signed.signature) : signed.signature;
      const result = await stripeService.processWebhook(Buffer.from(signed.payload, 'utf8'), signatureHeader);
      res.status(200).json({
        httpStatus: result.httpStatus,
        eventId: signed.eventId,
        signatureHeaderPreview: redactSecrets(signatureHeader).slice(0, 48),
        responseBody: result.responseBody,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
