import { randomBytes } from 'node:crypto';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  appUrl: string;
  sessionSecret: string;
  databaseUrl: string;
  trustProxy: boolean;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  stripePriceIdPro: string;
  githubClientId: string;
  githubClientSecret: string;
  enableDemoOauth: boolean;
  enableWebhookSimulator: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV === 'production' || env.NODE_ENV === 'test'
    ? env.NODE_ENV
    : 'development';
  const sessionSecret = env.SESSION_SECRET || (nodeEnv === 'production' ? '' : randomBytes(32).toString('hex'));
  const databaseUrl = env.DATABASE_URL || '';

  if (nodeEnv === 'production') {
    if (sessionSecret.length < 32 || sessionSecret.includes('change-me')) {
      throw new ConfigError('SESSION_SECRET must be at least 32 characters and must not contain change-me in production');
    }
    if (!databaseUrl) {
      throw new ConfigError('DATABASE_URL is required in production');
    }
  }

  return {
    nodeEnv,
    port: Number(env.PORT) || 4000,
    appUrl: env.APP_URL || 'http://localhost:4000',
    sessionSecret,
    databaseUrl,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    stripeSecretKey: env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || (nodeEnv !== 'production' ? 'whsec_test_local_simulator_secret_32ch' : ''),
    stripePriceIdPro: env.STRIPE_PRICE_ID_PRO || 'price_test_pro_monthly',
    githubClientId: env.GITHUB_CLIENT_ID || '',
    githubClientSecret: env.GITHUB_CLIENT_SECRET || '',
    enableDemoOauth: nodeEnv !== 'production' && env.ENABLE_DEMO_OAUTH !== '0',
    enableWebhookSimulator: env.ENABLE_WEBHOOK_SIMULATOR === '1' || nodeEnv !== 'production',
  };
}
