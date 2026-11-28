import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../api';
import type { FeatureFlags, User } from '../types';

interface AuthViewProps {
  features: FeatureFlags | null;
  onAuthenticated: (user: User, features?: FeatureFlags) => void;
}

type Mode = 'login' | 'register';

const CAPABILITIES: Array<{ title: string; detail: string }> = [
  {
    title: 'HttpOnly signed sessions',
    detail: 'HMAC-SHA256 session cookies with SameSite=Lax. No tokens in localStorage, no bearer headers in the browser.',
  },
  {
    title: 'Tenant isolation',
    detail: 'Every project read and delete re-checks ownerId against the signed-in user. Cross-tenant access returns 404.',
  },
  {
    title: 'Stripe raw-body HMAC',
    detail: 'Webhook bytes are verified with constructEvent before JSON parsing, then deduplicated on event.id.',
  },
  {
    title: 'Docker, Nginx and CI',
    detail: 'Non-root container, TLS reverse proxy, and a two-stage GitHub Actions pipeline for build and deploy.',
  },
];

export function AuthView({ features, onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const demoEnabled = features?.demoOauthEnabled ?? false;
  const githubConfigured = features?.oauthGithubConfigured ?? false;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const result = mode === 'login'
        ? await api.login(email.trim(), password)
        : await api.register(email.trim(), password, name.trim() || email.trim().split('@')[0] || 'Member');
      onAuthenticated(result.user);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.status === 429 ? 'Too many attempts. Wait a few minutes and retry.' : caught.message);
      } else {
        setError('Network request failed. Confirm the API server is running on port 4000.');
      }
    } finally {
      setPending(false);
    }
  }

  async function demoOAuth() {
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      const result = await api.demoOAuth();
      onAuthenticated(result.user, result.features);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Demo OAuth request failed.');
    } finally {
      setPending(false);
    }
  }

  function githubOAuth() {
    setError(null);
    if (!githubConfigured) {
      setNotice('GitHub OAuth is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or use demo OAuth.');
      return;
    }
    window.location.assign(api.githubOAuthStartUrl());
  }

  return (
    <div className="auth-layout">
      <section className="auth-layout__left" aria-label="Production capabilities">
        <h1 className="auth-headline">Production SaaS starter kit</h1>
        <p className="auth-lede">
          Auth, tenant isolation, Stripe test-mode checkout and idempotent webhooks in one auditable codebase.
        </p>
        <ul className="checklist">
          {CAPABILITIES.map((item, index) => (
            <li className="checklist__item" key={item.title}>
              <span className="checklist__index">{String(index + 1).padStart(2, '0')}</span>
              <span>
                <span className="checklist__title">{item.title}</span>
                <span className="checklist__detail">{item.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="auth-layout__right" aria-label="Sign in">
        <div className="panel">
          <div className="panel__header">
            <h2 className="panel__title">Account access</h2>
            <span className="tag tag--neutral">Session cookie</span>
          </div>
          <div className="panel__body">
            <div className="tabs" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={mode === 'login' ? 'tab tab--active' : 'tab'}
                onClick={() => { setMode('login'); setError(null); setNotice(null); }}
              >
                Email Login
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={mode === 'register' ? 'tab tab--active' : 'tab'}
                onClick={() => { setMode('register'); setError(null); setNotice(null); }}
              >
                Register
              </button>
            </div>

            {error ? (
              <div className="alert alert--error" role="alert">
                <span className="alert__title">Request rejected</span>
                <span className="alert__detail">{error}</span>
              </div>
            ) : null}
            {notice ? (
              <div className="alert alert--warning" role="status">
                <span className="alert__title">OAuth unavailable</span>
                <span className="alert__detail">{notice}</span>
              </div>
            ) : null}

            <form onSubmit={submit} noValidate>
              {mode === 'register' ? (
                <div className="field">
                  <label className="field__label" htmlFor="auth-name">Name</label>
                  <input
                    id="auth-name"
                    className="input"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={event => setName(event.target.value)}
                    placeholder="Ada Lovelace"
                  />
                </div>
              ) : null}
              <div className="field">
                <label className="field__label" htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  placeholder="you@company.com"
                />
              </div>
              <div className="field">
                <label className="field__label" htmlFor="auth-password">Password</label>
                <input
                  id="auth-password"
                  className="input"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  placeholder="At least 8 characters"
                />
                {mode === 'register' ? (
                  <span className="field__hint">Hashed with scrypt and a random salt on the server.</span>
                ) : null}
              </div>
              <button className="button button--block" type="submit" disabled={pending}>
                {pending ? <span className="spinner" aria-hidden="true" /> : null}
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <div className="auth-divider">or continue with</div>

            <div className="stack">
              <button className="button button--secondary button--block" type="button" onClick={githubOAuth} disabled={pending}>
                Continue with GitHub
                {githubConfigured ? null : <span className="tag tag--warning">Not configured</span>}
              </button>
              {demoEnabled ? (
                <button className="button button--ghost button--block" type="button" onClick={demoOAuth} disabled={pending}>
                  Demo OAuth sign-in
                  <span className="tag tag--accent">Demo</span>
                </button>
              ) : null}
            </div>
            <p className="small muted" style={{ marginTop: 16 }}>
              Sessions are stored in an HttpOnly cookie. The browser never persists an access token.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
