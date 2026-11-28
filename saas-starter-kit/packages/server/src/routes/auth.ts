import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { clearSessionCookie, SESSION_MAX_AGE_SECONDS, sessionCookie, signSessionToken } from '../auth/session.js';
import type { AppConfig } from '../config.js';
import type { DataStore, UserRecord } from '../db/store.js';
import { requireAuth } from '../middleware/auth.js';

export const OAUTH_STATE_COOKIE_NAME = 'saas_oauth_state';
const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_USER_URL = 'https://api.github.com/user';
const GITHUB_EMAILS_URL = 'https://api.github.com/user/emails';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'member' | 'admin';
  oauthProvider: string | null;
  stripeCustomerId: string | null;
  plan: 'free' | 'pro';
  subscriptionStatus: 'inactive' | 'active' | 'past_due' | 'canceled';
  createdAt: string;
}

export interface FeatureFlags {
  oauthGithubConfigured: boolean;
  demoOauthEnabled: boolean;
  stripeConfigured: boolean;
  webhookSimulatorEnabled: boolean;
}

export function sanitizeUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    oauthProvider: user.oauthProvider,
    stripeCustomerId: user.stripeCustomerId,
    plan: user.plan,
    subscriptionStatus: user.subscriptionStatus,
    createdAt: user.createdAt,
  };
}

export function featureFlags(config: AppConfig): FeatureFlags {
  return {
    oauthGithubConfigured: Boolean(config.githubClientId && config.githubClientSecret),
    demoOauthEnabled: config.enableDemoOauth,
    stripeConfigured: Boolean(config.stripeSecretKey),
    webhookSimulatorEnabled: config.enableWebhookSimulator,
  };
}

function readCookie(req: Request, name: string): string | null {
  const pair = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  if (!pair) return null;
  try {
    return decodeURIComponent(pair.slice(name.length + 1));
  } catch {
    return null;
  }
}

function stateCookie(value: string, config: AppConfig): string {
  return `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600${config.nodeEnv === 'production' ? '; Secure' : ''}`;
}

function clearStateCookie(config: AppConfig): string {
  return `${OAUTH_STATE_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${config.nodeEnv === 'production' ? '; Secure' : ''}`;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function issueSession(res: Response, config: AppConfig, user: UserRecord): void {
  const token = signSessionToken({ uid: user.id, role: user.role, exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000 }, config.sessionSecret);
  res.setHeader('Set-Cookie', sessionCookie(token, config.nodeEnv));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function upsertOAuthUser(store: DataStore, provider: string, subject: string, email: string, name: string): Promise<UserRecord> {
  const linked = await store.findUserByOAuth(provider, subject);
  if (linked) return linked;
  const existing = await store.findUserByEmail(email);
  if (existing) throw new Error('Email is already registered with another sign-in method');
  return store.createUser({
    email,
    name,
    passwordHash: null,
    role: 'member',
    oauthProvider: provider,
    oauthSubject: subject,
    stripeCustomerId: null,
    plan: 'free',
    subscriptionStatus: 'inactive',
  });
}

interface GithubTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GithubProfile {
  id?: number;
  login?: string;
  name?: string | null;
  email?: string | null;
}

interface GithubEmail {
  email?: string;
  primary?: boolean;
  verified?: boolean;
}

async function fetchGithubEmail(accessToken: string, profile: GithubProfile): Promise<string> {
  if (profile.email) return profile.email;
  const response = await fetch(GITHUB_EMAILS_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'saas-starter-kit' },
  });
  if (!response.ok) throw new Error('GitHub email lookup failed');
  const emails = (await response.json()) as GithubEmail[];
  const preferred = emails.find(entry => entry.primary && entry.verified) || emails.find(entry => entry.verified) || emails[0];
  if (!preferred?.email) throw new Error('GitHub account has no verified email');
  return preferred.email;
}

export function createAuthRouter(config: AppConfig, store: DataStore): Router {
  const router = Router();

  router.get('/features', (_req, res) => {
    res.status(200).json({ features: featureFlags(config) });
  });

  router.post('/register', async (req, res, next) => {
    try {
      const email = text(req.body?.email).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const name = text(req.body?.name) || email.split('@')[0] || 'Member';
      if (!EMAIL_PATTERN.test(email)) {
        res.status(400).json({ error: 'A valid email address is required' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters' });
        return;
      }
      if (await store.findUserByEmail(email)) {
        res.status(409).json({ error: 'Email is already registered' });
        return;
      }
      const user = await store.createUser({
        email,
        name,
        passwordHash: hashPassword(password),
        role: 'member',
        oauthProvider: null,
        oauthSubject: null,
        stripeCustomerId: null,
        plan: 'free',
        subscriptionStatus: 'inactive',
      });
      await store.addAuditLog({ userId: user.id, action: 'auth.register', detail: 'Account created with email and password' });
      issueSession(res, config, user);
      res.status(201).json({ user: sanitizeUser(user) });
    } catch (error) {
      if (error instanceof Error && /already exists/i.test(error.message)) {
        res.status(409).json({ error: 'Email is already registered' });
        return;
      }
      next(error);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const email = text(req.body?.email).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const user = email ? await store.findUserByEmail(email) : null;
      if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      await store.addAuditLog({ userId: user.id, action: 'auth.login', detail: 'Signed in with email and password' });
      issueSession(res, config, user);
      res.status(200).json({ user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', clearSessionCookie(config.nodeEnv));
    res.status(200).json({ ok: true });
  });

  router.get('/me', requireAuth(config, store), (req, res) => {
    res.status(200).json({ user: sanitizeUser(req.user!), features: featureFlags(config) });
  });

  router.get('/oauth/github/start', (req, res) => {
    if (!config.githubClientId || !config.githubClientSecret) {
      res.status(501).json({
        error: 'GitHub OAuth is not configured',
        code: 'OAUTH_NOT_CONFIGURED',
        hint: 'Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or use the demo OAuth endpoint when enabled.',
      });
      return;
    }
    const state = randomBytes(24).toString('base64url');
    const redirectUri = `${config.appUrl.replace(/\/$/, '')}/api/auth/oauth/github/callback`;
    const authorizeUrl = new URL(GITHUB_AUTHORIZE_URL);
    authorizeUrl.searchParams.set('client_id', config.githubClientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('scope', 'read:user user:email');
    authorizeUrl.searchParams.set('state', state);
    res.setHeader('Set-Cookie', stateCookie(state, config));
    res.redirect(302, authorizeUrl.toString());
  });

  router.get('/oauth/github/callback', async (req, res, next) => {
    try {
      const expectedState = readCookie(req, OAUTH_STATE_COOKIE_NAME);
      const receivedState = text(req.query.state);
      res.setHeader('Set-Cookie', clearStateCookie(config));
      if (!expectedState || !receivedState || !safeEqual(expectedState, receivedState)) {
        res.redirect(302, '/?oauth=state_mismatch');
        return;
      }
      const code = text(req.query.code);
      if (!code || !config.githubClientId || !config.githubClientSecret) {
        res.redirect(302, '/?oauth=failed');
        return;
      }
      const redirectUri = `${config.appUrl.replace(/\/$/, '')}/api/auth/oauth/github/callback`;
      const tokenResponse = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'saas-starter-kit' },
        body: JSON.stringify({ client_id: config.githubClientId, client_secret: config.githubClientSecret, code, redirect_uri: redirectUri }),
      });
      const tokenPayload = (await tokenResponse.json()) as GithubTokenResponse;
      if (!tokenResponse.ok || !tokenPayload.access_token) {
        res.redirect(302, '/?oauth=failed');
        return;
      }
      const profileResponse = await fetch(GITHUB_USER_URL, {
        headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'saas-starter-kit' },
      });
      if (!profileResponse.ok) {
        res.redirect(302, '/?oauth=failed');
        return;
      }
      const profile = (await profileResponse.json()) as GithubProfile;
      if (typeof profile.id !== 'number') {
        res.redirect(302, '/?oauth=failed');
        return;
      }
      const email = (await fetchGithubEmail(tokenPayload.access_token, profile)).toLowerCase();
      const user = await upsertOAuthUser(store, 'github', String(profile.id), email, profile.name || profile.login || email.split('@')[0] || 'Member');
      await store.addAuditLog({ userId: user.id, action: 'auth.oauth.github', detail: 'Signed in with GitHub OAuth' });
      issueSession(res, config, user);
      res.redirect(302, '/');
    } catch (error) {
      if (error instanceof Error && error.message === 'Email is already registered with another sign-in method') {
        res.redirect(302, '/?oauth=account_exists');
        return;
      }
      next(error);
    }
  });

  router.post('/oauth/demo', async (req, res, next) => {
    try {
      if (!config.enableDemoOauth) {
        res.status(403).json({ error: 'Demo OAuth is disabled', code: 'DEMO_OAUTH_DISABLED' });
        return;
      }
      const requestedEmail = text(req.body?.email).toLowerCase();
      const email = EMAIL_PATTERN.test(requestedEmail) ? requestedEmail : 'demo.oauth@example.com';
      const name = text(req.body?.name) || 'Demo OAuth User';
      const user = await upsertOAuthUser(store, 'demo', email, email, name);
      await store.addAuditLog({ userId: user.id, action: 'auth.oauth.demo', detail: 'Signed in with demo OAuth provider' });
      issueSession(res, config, user);
      res.status(200).json({ user: sanitizeUser(user), features: featureFlags(config) });
    } catch (error) {
      if (error instanceof Error && error.message === 'Email is already registered with another sign-in method') {
        res.status(409).json({ error: error.message, code: 'ACCOUNT_EXISTS' });
        return;
      }
      next(error);
    }
  });

  return router;
}
