import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import Stripe from 'stripe';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MemoryStore } from '../src/db/memory-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const file = (name: string) => readFileSync(path.join(root, name), 'utf8');

test('real HTTP lifecycle preserves sessions, tenant isolation, quota, and webhook idempotency', async () => {
  const config = loadConfig({ NODE_ENV: 'test', ENABLE_DEMO_OAUTH: '1', GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-client-secret' });
  const store = new MemoryStore();
  const server = createServer(createApp({ config, store }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const cookies = { a: '', b: '', demo: '' };
    type Jar = keyof typeof cookies;
    async function send(route: string, options: { method?: string; body?: unknown; jar?: Jar; signature?: string; raw?: string } = {}) {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (options.jar && cookies[options.jar]) headers.Cookie = cookies[options.jar];
      if (options.body !== undefined || options.raw !== undefined) headers['Content-Type'] = 'application/json';
      if (options.signature) headers['Stripe-Signature'] = options.signature;
      const response = await fetch(base + route, { method: options.method || 'GET', headers, body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)) });
      const setCookie = response.headers.get('set-cookie');
      if (options.jar && setCookie) cookies[options.jar] = setCookie.split(';')[0]!;
      return { status: response.status, body: await response.json() as Record<string, any>, setCookie };
    }

    const health = await send('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    const publicFeatures = await send('/api/auth/features');
    assert.equal(publicFeatures.status, 200);
    assert.deepEqual(publicFeatures.body.features, { oauthGithubConfigured: true, demoOauthEnabled: true, stripeConfigured: false, webhookSimulatorEnabled: true });
    assert.equal(JSON.stringify(publicFeatures.body).includes(config.githubClientSecret), false);
    assert.equal((await send('/api')).status, 404);

    const a = await send('/api/auth/register', { method: 'POST', jar: 'a', body: { email: 'tenant-a@example.com', password: 'correct horse battery', name: 'Tenant A' } });
    assert.equal(a.status, 201);
    assert.match(a.setCookie || '', /saas_session=.*HttpOnly.*SameSite=Lax/);
    const aId = a.body.user.id as string;
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const created = await send('/api/projects', { method: 'POST', jar: 'a', body: { name: `Project ${i}`, environment: 'dev' } });
      assert.equal(created.status, 201);
      ids.push(created.body.project.id);
    }
    const fourth = await send('/api/projects', { method: 'POST', jar: 'a', body: { name: 'Project 4' } });
    assert.equal(fourth.status, 403);
    assert.equal(fourth.body.code, 'PLAN_LIMIT_REACHED');

    const b = await send('/api/auth/register', { method: 'POST', jar: 'b', body: { email: 'tenant-b@example.com', password: 'correct horse battery', name: 'Tenant B' } });
    assert.equal(b.status, 201);
    assert.notEqual(cookies.a, cookies.b);
    assert.deepEqual((await send('/api/projects', { jar: 'b' })).body.projects, []);
    assert.equal((await send(`/api/projects/${ids[0]}`, { jar: 'b' })).status, 404);
    assert.equal((await send(`/api/projects/${ids[0]}`, { method: 'DELETE', jar: 'b' })).status, 404);
    assert.equal((await send(`/api/projects/${ids[0]}`, { jar: 'a' })).status, 200);

    const payload = JSON.stringify({ id: 'evt_e2e_checkout', object: 'event', type: 'checkout.session.completed', livemode: false, created: Math.floor(Date.now() / 1000), data: { object: { id: 'cs_e2e', object: 'checkout.session', mode: 'subscription', client_reference_id: aId, metadata: { userId: aId }, customer: 'cus_e2e_a' } } });
    const stripe = new Stripe('unconfigured', { apiVersion: '2025-02-24.acacia' });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: config.stripeWebhookSecret });
    const webhook = await send('/api/webhooks/stripe', { method: 'POST', raw: payload, signature });
    assert.equal(webhook.status, 200);
    assert.equal(webhook.body.duplicate, undefined);
    assert.equal((await send('/api/auth/me', { jar: 'a' })).body.user.plan, 'pro');
    assert.equal((await send('/api/auth/me', { jar: 'a' })).body.user.subscriptionStatus, 'active');
    assert.equal((await send('/api/billing/status', { jar: 'b' })).body.recentEvents.length, 0);
    assert.equal((await send('/api/billing/status', { jar: 'a' })).body.recentEvents.length, 1);
    assert.equal((await send('/api/projects', { method: 'POST', jar: 'a', body: { name: 'Project 4' } })).status, 201);
    const replay = await send('/api/webhooks/stripe', { method: 'POST', raw: payload, signature });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal((await store.listStripeEvents()).length, 1);
    const tampered = await send('/api/webhooks/stripe', { method: 'POST', raw: payload, signature: signature.replace(/v1=[0-9a-f]+/, 'v1=bad') });
    assert.equal(tampered.status, 400);
    assert.equal(tampered.body.code, 'INVALID_SIGNATURE');

    const impersonation = await send('/api/auth/oauth/demo', { method: 'POST', body: { email: 'tenant-a@example.com' } });
    assert.equal(impersonation.status, 409);
    const demo = await send('/api/auth/oauth/demo', { method: 'POST', jar: 'demo', body: { email: 'demo@example.com' } });
    assert.equal(demo.status, 200);
    assert.match(demo.setCookie || '', /HttpOnly/);
    const logout = await send('/api/auth/logout', { method: 'POST', jar: 'a' });
    assert.equal(logout.status, 200);
    assert.match(logout.setCookie || '', /Max-Age=0/);
    assert.equal((await send('/api/auth/me', { jar: 'a' })).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('deployment, design, documentation, and tracked-file security contracts', () => {
  const gitignore = file('.gitignore');
  for (const name of ['.ai/', 'AGENTS.md', '.env', 'certbot/']) assert.ok(gitignore.includes(name));
  const dockerignore = file('.dockerignore');
  for (const name of ['.git', '.ai', 'AGENTS.md', '.env', 'certbot']) assert.ok(dockerignore.includes(name));
  const dockerfile = file('Dockerfile');
  for (const phrase of ['USER appuser', '/repo/packages/server/dist', 'EXPOSE 4000', 'HEALTHCHECK']) assert.ok(dockerfile.includes(phrase));
  const compose = file('docker-compose.yml');
  for (const phrase of ['postgres:', 'app:', 'nginx:', 'certbot:', 'tls', 'service_healthy', 'TRUST_PROXY']) assert.ok(compose.includes(phrase));
  assert.doesNotMatch(compose, /(?:sk_(?:test|live)|whsec)_[A-Za-z0-9]{16,}/);
  for (const name of ['nginx/default.conf', 'nginx/https.conf.template']) {
    const config = file(name);
    for (const phrase of ['proxy_pass_request_headers on', 'X-Forwarded-Proto', 'X-Forwarded-For']) assert.ok(config.includes(phrase), `${name}: ${phrase}`);
  }
  const script = file('scripts/init-letsencrypt.sh');
  assert.equal(script.includes('\r'), false);
  assert.match(script, /cat\s+"\$\{TMP_CONF\}"\s*>\s*nginx\/default\.conf/);
  assert.doesNotMatch(script, /^\s*mv\s+.*nginx\/default\.conf/m);
  const workflow = readFileSync(path.resolve(root, '../.github/workflows/ci.yml'), 'utf8');
  for (const phrase of ['pnpm lint', 'pnpm test', 'pnpm build', 'docker build', 'needs: saas-ci', 'configured=false', "steps.check.outputs.configured == 'true'"]) assert.ok(workflow.includes(phrase));
  const css = file('packages/web/src/styles.css');
  assert.doesNotMatch(css, /box-shadow\s*:/i);
  for (const match of css.matchAll(/border-radius\s*:\s*([^;]+);/g)) assert.ok(['0', '0px', '50%'].includes(match[1]!.trim()));
  const readme = file('README.md');
  for (const phrase of ['```mermaid', 'demo-preview.gif', 'Troubleshooting', '/api/auth/features']) assert.ok(readme.includes(phrase));
  assert.doesNotMatch(readme, /[\u3400-\u9fff]|\b(?:delve|unleash|seamless|revolutionary|game-changer|cutting-edge|empower)\b/i);
  assert.match(file('.env.example'), /ENABLE_WEBHOOK_SIMULATOR=0/);
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
  for (const name of [...tracked, 'packages/server/test/api-e2e-and-deploy-contract.test.ts']) {
    if (name === 'pnpm-lock.yaml') continue;
    const content = file(name);
    assert.doesNotMatch(content, /[\u3400-\u9fff]/, name);
    if (!name.includes('/test/') && name !== 'packages/server/src/config.ts') {
      assert.doesNotMatch(content, /(?:sk_(?:test|live)|whsec)_[A-Za-z0-9]{16,}/, name);
    }
  }
});
