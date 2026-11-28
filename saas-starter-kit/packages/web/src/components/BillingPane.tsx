import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import type { BillingStatus, SimulateWebhookResult, SimulatedEventType } from '../types';

interface BillingPaneProps {
  refreshToken: number;
  onBillingChanged: () => void;
}

const EVENT_TYPES: SimulatedEventType[] = [
  'checkout.session.completed',
  'invoice.payment_failed',
  'customer.subscription.deleted',
];

function statusTagClass(status: BillingStatus['subscriptionStatus']): string {
  if (status === 'active') return 'tag tag--success';
  if (status === 'past_due') return 'tag tag--warning';
  if (status === 'canceled') return 'tag tag--error';
  return 'tag tag--neutral';
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().replace('T', ' ').replace('Z', 'Z');
}

function resultTone(result: SimulateWebhookResult): string {
  if (result.httpStatus >= 400) return 'result-log result-log--error';
  if ('duplicate' in result.responseBody && result.responseBody.duplicate) return 'result-log result-log--duplicate';
  return 'result-log result-log--ok';
}

export function BillingPane({ refreshToken, onBillingChanged }: BillingPaneProps) {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkoutPending, setCheckoutPending] = useState(false);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);

  const [eventType, setEventType] = useState<SimulatedEventType>('checkout.session.completed');
  const [reuseLastEventId, setReuseLastEventId] = useState(false);
  const [tamperSignature, setTamperSignature] = useState(false);
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [dispatchPending, setDispatchPending] = useState(false);
  const [result, setResult] = useState<SimulateWebhookResult | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await api.billingStatus();
      setStatus(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Unable to load billing status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  async function startCheckout() {
    setCheckoutPending(true);
    setCheckoutNotice(null);
    setError(null);
    try {
      const session = await api.checkout();
      setCheckoutNotice(`Checkout session ${session.sessionId} created. Redirecting to Stripe test mode.`);
      window.location.assign(session.checkoutUrl);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 501) {
        setCheckoutNotice(caught.hint || 'Stripe checkout is not configured. Set STRIPE_SECRET_KEY and STRIPE_PRICE_ID_PRO.');
      } else {
        setError(caught instanceof ApiError ? caught.message : 'Unable to create a checkout session.');
      }
    } finally {
      setCheckoutPending(false);
    }
  }

  async function dispatchWebhook() {
    setDispatchPending(true);
    setDispatchError(null);
    try {
      const payload: { eventType: SimulatedEventType; eventId?: string; tamperSignature?: boolean } = { eventType };
      if (reuseLastEventId && lastEventId) payload.eventId = lastEventId;
      if (tamperSignature) payload.tamperSignature = true;
      const next = await api.simulateWebhook(payload);
      setResult(next);
      setLastEventId(next.eventId);
      await load();
      onBillingChanged();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 403) {
        setDispatchError('Webhook simulator is disabled on this server (ENABLE_WEBHOOK_SIMULATOR=0).');
      } else {
        setDispatchError(caught instanceof ApiError ? caught.message : 'Webhook dispatch failed.');
      }
    } finally {
      setDispatchPending(false);
    }
  }

  const simulatorEnabled = status?.webhookSimulatorEnabled ?? false;
  const stripeConfigured = status?.stripeConfigured ?? false;
  const duplicateFlag = result && 'duplicate' in result.responseBody ? result.responseBody.duplicate === true : false;

  return (
    <div>
      <section className="panel" aria-label="Subscription">
        <div className="panel__header">
          <div>
            <h2 className="panel__title">Subscription</h2>
            <span className="panel__subtitle">Stripe test mode</span>
          </div>
          <span className={status ? statusTagClass(status.subscriptionStatus) : 'tag tag--neutral'}>
            {status ? status.subscriptionStatus.toUpperCase() : 'LOADING'}
          </span>
        </div>
        <div className="panel__body">
          {loading && !status ? (
            <div className="loading-screen">
              <span className="spinner" aria-hidden="true" />
              Loading billing status
            </div>
          ) : null}
          {error ? (
            <div className="alert alert--error" role="alert">
              <span className="alert__title">Billing request failed</span>
              <span className="alert__detail">{error}</span>
            </div>
          ) : null}
          {status ? (
            <div className="stack">
              <div className="inline-meta">
                <span className={status.plan === 'pro' ? 'tag tag--accent' : 'tag tag--neutral'}>
                  {status.plan === 'pro' ? 'PRO' : 'FREE'}
                </span>
                <span className={statusTagClass(status.subscriptionStatus)}>{status.subscriptionStatus}</span>
                <span className={stripeConfigured ? 'tag tag--success' : 'tag tag--warning'}>
                  {stripeConfigured ? 'Stripe key configured' : 'Stripe key missing'}
                </span>
                <span className={simulatorEnabled ? 'tag tag--success' : 'tag tag--neutral'}>
                  {simulatorEnabled ? 'Simulator enabled' : 'Simulator disabled'}
                </span>
              </div>
              <div className="result-log__grid">
                <span className="result-log__key">Customer</span>
                <span className="result-log__value">{status.stripeCustomerId || 'not linked'}</span>
                <span className="result-log__key">Plan</span>
                <span className="result-log__value">{status.plan}</span>
                <span className="result-log__key">Status</span>
                <span className="result-log__value">{status.subscriptionStatus}</span>
              </div>
              <div className="button-row">
                <button className="button" type="button" onClick={() => void startCheckout()} disabled={checkoutPending}>
                  {checkoutPending ? <span className="spinner" aria-hidden="true" /> : null}
                  Upgrade to Pro (Stripe Test Checkout)
                </button>
              </div>
              {checkoutNotice ? (
                <div className="alert alert--warning" role="status">
                  <span className="alert__title">Checkout</span>
                  <span className="alert__detail">{checkoutNotice}</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="panel" aria-label="Webhook idempotency workbench">
        <div className="panel__header">
          <div>
            <h2 className="panel__title">Signed Stripe Webhook Idempotency Workbench</h2>
            <span className="panel__subtitle">Raw-body HMAC verification and event.id deduplication</span>
          </div>
          <span className="tag tag--accent">POST /api/webhooks/stripe</span>
        </div>

        <div className="workbench">
          <div className="workbench__controls">
            <div className="field">
              <label className="field__label" htmlFor="event-type">Event type</label>
              <select
                id="event-type"
                className="select"
                value={eventType}
                onChange={event => setEventType(event.target.value as SimulatedEventType)}
                disabled={dispatchPending || !simulatorEnabled}
              >
                {EVENT_TYPES.map(entry => (
                  <option key={entry} value={entry}>{entry}</option>
                ))}
              </select>
            </div>

            <div className="checkbox-row">
              <input
                id="reuse-event-id"
                type="checkbox"
                checked={reuseLastEventId}
                onChange={event => setReuseLastEventId(event.target.checked)}
                disabled={dispatchPending || !simulatorEnabled || !lastEventId}
              />
              <label htmlFor="reuse-event-id">
                Reuse last event ID
                <span className="checkbox-row__hint">
                  {lastEventId ? `Replays ${lastEventId} to prove idempotent deduplication (200 duplicate: true).` : 'Dispatch once to capture an event ID.'}
                </span>
              </label>
            </div>

            <div className="checkbox-row">
              <input
                id="tamper-signature"
                type="checkbox"
                checked={tamperSignature}
                onChange={event => setTamperSignature(event.target.checked)}
                disabled={dispatchPending || !simulatorEnabled}
              />
              <label htmlFor="tamper-signature">
                Tamper signature
                <span className="checkbox-row__hint">Corrupts the v1 HMAC so the raw-body verifier rejects the request with 400 INVALID_SIGNATURE.</span>
              </label>
            </div>

            <div className="button-row" style={{ marginTop: 16 }}>
              <button className="button" type="button" onClick={() => void dispatchWebhook()} disabled={dispatchPending || !simulatorEnabled}>
                {dispatchPending ? <span className="spinner" aria-hidden="true" /> : null}
                Dispatch Signed Webhook
              </button>
              <button
                className="button button--ghost"
                type="button"
                onClick={() => { setResult(null); setDispatchError(null); }}
                disabled={dispatchPending}
              >
                Clear result
              </button>
            </div>

            {!simulatorEnabled ? (
              <div className="alert alert--warning" role="status" style={{ marginTop: 16, marginBottom: 0 }}>
                <span className="alert__title">Simulator disabled</span>
                <span className="alert__detail">Set ENABLE_WEBHOOK_SIMULATOR=1 outside production to enable interactive dispatch.</span>
              </div>
            ) : null}

            {dispatchError ? (
              <div className="alert alert--error" role="alert" style={{ marginTop: 16, marginBottom: 0 }}>
                <span className="alert__title">Dispatch failed</span>
                <span className="alert__detail">{dispatchError}</span>
              </div>
            ) : null}
          </div>

          {result ? (
            <div className={resultTone(result)} role="status">
              <div className="result-log__head">
                <span className="result-log__status">HTTP {result.httpStatus}</span>
                <span className={result.httpStatus >= 400 ? 'tag tag--error' : 'tag tag--success'}>
                  {result.httpStatus >= 400 ? 'REJECTED' : 'ACCEPTED'}
                </span>
                <span className={duplicateFlag ? 'tag tag--warning' : 'tag tag--neutral'}>
                  duplicate: {String(duplicateFlag)}
                </span>
                <span className="tag tag--neutral">{eventType}</span>
              </div>
              <div className="result-log__grid">
                <span className="result-log__key">Event ID</span>
                <span className="result-log__value">{result.eventId}</span>
                <span className="result-log__key">Signature</span>
                <span className="result-log__value">{result.signatureHeaderPreview}</span>
                <span className="result-log__key">Duplicate</span>
                <span className="result-log__value">{String(duplicateFlag)}</span>
              </div>
              <pre className="result-log__body">{JSON.stringify(result.responseBody, null, 2)}</pre>
            </div>
          ) : (
            <p className="table__empty">No dispatch yet. Send a signed event to inspect the verifier response.</p>
          )}

          <div className="section-title">Recent stripe_events</div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Event ID</th>
                  <th scope="col">Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Summary</th>
                  <th scope="col">Processed</th>
                </tr>
              </thead>
              <tbody>
                {status && status.recentEvents.length > 0 ? (
                  status.recentEvents.map(entry => (
                    <tr key={entry.eventId}>
                      <td className="table__mono">{entry.eventId}</td>
                      <td className="table__mono">{entry.eventType}</td>
                      <td>
                        <span className={entry.status === 'processed' ? 'tag tag--success' : 'tag tag--error'}>{entry.status}</span>
                      </td>
                      <td>{entry.summary}</td>
                      <td className="table__mono">{formatTimestamp(entry.processedAt)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="table__empty" colSpan={5}>No webhook events recorded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="section-title">Audit log</div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Detail</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {status && status.auditLogs.length > 0 ? (
                  status.auditLogs.map(entry => (
                    <tr key={entry.id}>
                      <td className="table__mono">{entry.action}</td>
                      <td>{entry.detail}</td>
                      <td className="table__mono">{formatTimestamp(entry.createdAt)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="table__empty" colSpan={3}>No audit entries yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
