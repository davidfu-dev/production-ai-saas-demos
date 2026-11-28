export type Plan = 'free' | 'pro';
export type SubscriptionStatus = 'inactive' | 'active' | 'past_due' | 'canceled';
export type Environment = 'dev' | 'staging' | 'prod';
export type Role = 'member' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  oauthProvider: string | null;
  stripeCustomerId: string | null;
  plan: Plan;
  subscriptionStatus: SubscriptionStatus;
  createdAt: string;
}

export interface FeatureFlags {
  oauthGithubConfigured: boolean;
  demoOauthEnabled: boolean;
  stripeConfigured: boolean;
  webhookSimulatorEnabled: boolean;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  environment: Environment;
  createdAt: string;
}

export interface ProjectQuota {
  plan: Plan;
  limit: number | null;
  used: number;
}

export interface StripeEvent {
  eventId: string;
  eventType: string;
  status: 'processed' | 'failed';
  userId: string | null;
  summary: string;
  processedAt: string;
}

export interface AuditLog {
  id: string;
  userId: string | null;
  action: string;
  detail: string;
  createdAt: string;
}

export interface BillingStatus {
  plan: Plan;
  subscriptionStatus: SubscriptionStatus;
  stripeCustomerId: string | null;
  stripeConfigured: boolean;
  webhookSimulatorEnabled: boolean;
  recentEvents: StripeEvent[];
  auditLogs: AuditLog[];
}

export type SimulatedEventType =
  | 'checkout.session.completed'
  | 'invoice.payment_failed'
  | 'customer.subscription.deleted';

export type WebhookResponseBody =
  | { received: true; duplicate?: true; eventId: string }
  | { error: string; code: 'INVALID_SIGNATURE' };

export interface SimulateWebhookResult {
  httpStatus: number;
  eventId: string;
  signatureHeaderPreview: string;
  responseBody: WebhookResponseBody;
}

export interface MeResponse {
  user: User;
  features: FeatureFlags;
}

export interface AuthResponse {
  user: User;
}

export interface DemoOAuthResponse {
  user: User;
  features: FeatureFlags;
}

export interface ProjectsResponse {
  projects: Project[];
  quota: ProjectQuota;
}

export interface ProjectResponse {
  project: Project;
}

export interface DeleteProjectResponse {
  ok: true;
  deletedId: string;
}

export interface CheckoutResponse {
  checkoutUrl: string;
  sessionId: string;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  hint?: string;
  allowed?: string[];
}
