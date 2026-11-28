import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from './api';
import { AuthView } from './components/AuthView';
import { BillingPane } from './components/BillingPane';
import { ProjectsPane } from './components/ProjectsPane';
import type { FeatureFlags, User } from './types';

function planTagClass(plan: User['plan']): string {
  return plan === 'pro' ? 'tag tag--accent' : 'tag tag--neutral';
}

function subscriptionTagClass(status: User['subscriptionStatus']): string {
  if (status === 'active') return 'tag tag--success';
  if (status === 'past_due') return 'tag tag--warning';
  if (status === 'canceled') return 'tag tag--error';
  return 'tag tag--neutral';
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [booting, setBooting] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    const featureRequest = api.features().catch(() => null);
    try {
      const result = await api.me();
      setUser(result.user);
      setFeatures(result.features);
      setSessionError(null);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setUser(null);
      } else {
        setSessionError(caught instanceof ApiError ? caught.message : 'Unable to reach the API server.');
      }
    } finally {
      const result = await featureRequest;
      if (result) setFeatures(result.features);
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const handleAuthenticated = useCallback((nextUser: User, nextFeatures?: FeatureFlags) => {
    setUser(nextUser);
    if (nextFeatures) setFeatures(nextFeatures);
    setRefreshToken(token => token + 1);
    void refreshSession();
  }, [refreshSession]);

  const handleBillingChanged = useCallback(() => {
    void refreshSession();
  }, [refreshSession]);

  const handleProjectsChanged = useCallback(() => {
    setRefreshToken(token => token + 1);
  }, []);

  async function logout() {
    try {
      await api.logout();
    } catch {
      // The cookie is cleared server-side; a failed call still resets local state.
    }
    setUser(null);
    setRefreshToken(token => token + 1);
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar__brand">
          <span className="top-bar__title">SaaS Starter Kit</span>
          <span className="top-bar__meta">Auth / Tenants / Stripe</span>
        </div>
        <div className="top-bar__right">
          {user ? (
            <>
              <span className="top-bar__user">{user.email}</span>
              <button className="top-bar__button" type="button" onClick={() => void logout()}>
                Logout
              </button>
            </>
          ) : (
            <span className="top-bar__meta">Not signed in</span>
          )}
        </div>
      </header>

      <main className="page">
        {booting ? (
          <div className="loading-screen">
            <span className="spinner" aria-hidden="true" />
            Restoring session
          </div>
        ) : user ? (
          <>
            <div className="status-strip">
              <div className="status-strip__cell">
                <span className="status-strip__label">Signed in</span>
                <span className="status-strip__value status-strip__value--mono">{user.email}</span>
              </div>
              <div className="status-strip__cell">
                <span className="status-strip__label">Role</span>
                <span className="status-strip__value">{user.role}</span>
              </div>
              <div className="status-strip__cell">
                <span className="status-strip__label">Plan</span>
                <span className="status-strip__value">
                  <span className={planTagClass(user.plan)}>{user.plan === 'pro' ? 'PRO' : 'FREE'}</span>
                </span>
              </div>
              <div className="status-strip__cell">
                <span className="status-strip__label">Subscription</span>
                <span className="status-strip__value">
                  <span className={subscriptionTagClass(user.subscriptionStatus)}>{user.subscriptionStatus}</span>
                </span>
              </div>
              <div className="status-strip__cell">
                <span className="status-strip__label">Provider</span>
                <span className="status-strip__value status-strip__value--mono">{user.oauthProvider || 'password'}</span>
              </div>
            </div>

            {sessionError ? (
              <div className="alert alert--error" role="alert">
                <span className="alert__title">Session refresh failed</span>
                <span className="alert__detail">{sessionError}</span>
              </div>
            ) : null}

            <div className="split-grid">
              <div className="column">
                <ProjectsPane
                  plan={user.plan}
                  onPlanLimitReached={handleBillingChanged}
                  onProjectsChanged={handleProjectsChanged}
                />
              </div>
              <div className="column column--right">
                <BillingPane refreshToken={refreshToken} onBillingChanged={handleBillingChanged} />
              </div>
            </div>
          </>
        ) : (
          <>
            {sessionError ? (
              <div className="alert alert--error" role="alert">
                <span className="alert__title">API unreachable</span>
                <span className="alert__detail">{sessionError}</span>
              </div>
            ) : null}
            <AuthView features={features} onAuthenticated={handleAuthenticated} />
          </>
        )}
      </main>

      <footer className="footer-note">
        HttpOnly session cookies, tenant-scoped projects, raw-body Stripe signature verification, atomic event.id deduplication.
      </footer>
    </div>
  );
}
