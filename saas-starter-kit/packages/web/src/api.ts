import type {
  ApiErrorBody,
  AuthResponse,
  BillingStatus,
  CheckoutResponse,
  DeleteProjectResponse,
  DemoOAuthResponse,
  Environment,
  FeatureFlags,
  MeResponse,
  ProjectResponse,
  ProjectsResponse,
  SimulateWebhookResult,
  SimulatedEventType,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly hint: string | null;

  constructor(status: number, body: ApiErrorBody | null, fallback: string) {
    super(body?.error || fallback);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.code ?? null;
    this.hint = body?.hint ?? null;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = {
    method: options.method ?? 'GET',
    // Session cookies are HttpOnly and signed by the server; the browser must always send them.
    credentials: 'include',
    headers: { Accept: 'application/json' },
  };
  if (options.body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(`/api${path}`, init);
  const raw = await response.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(response.status, (parsed as ApiErrorBody | null) ?? null, `Request failed with status ${response.status}`);
  }
  return parsed as T;
}

export const api = {
  features(): Promise<{ features: FeatureFlags }> {
    return request<{ features: FeatureFlags }>('/auth/features');
  },

  me(): Promise<MeResponse> {
    return request<MeResponse>('/auth/me');
  },

  login(email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } });
  },

  register(email: string, password: string, name: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/register', { method: 'POST', body: { email, password, name } });
  },

  logout(): Promise<{ ok: true }> {
    return request<{ ok: true }>('/auth/logout', { method: 'POST' });
  },

  demoOAuth(email?: string, name?: string): Promise<DemoOAuthResponse> {
    return request<DemoOAuthResponse>('/auth/oauth/demo', { method: 'POST', body: { email, name } });
  },

  githubOAuthStartUrl(): string {
    return '/api/auth/oauth/github/start';
  },

  listProjects(): Promise<ProjectsResponse> {
    return request<ProjectsResponse>('/projects');
  },

  createProject(name: string, environment: Environment): Promise<ProjectResponse> {
    return request<ProjectResponse>('/projects', { method: 'POST', body: { name, environment } });
  },

  deleteProject(id: string): Promise<DeleteProjectResponse> {
    return request<DeleteProjectResponse>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  billingStatus(): Promise<BillingStatus> {
    return request<BillingStatus>('/billing/status');
  },

  checkout(): Promise<CheckoutResponse> {
    return request<CheckoutResponse>('/billing/checkout', { method: 'POST' });
  },

  simulateWebhook(input: {
    eventType: SimulatedEventType;
    eventId?: string;
    tamperSignature?: boolean;
  }): Promise<SimulateWebhookResult> {
    return request<SimulateWebhookResult>('/billing/simulate-webhook', { method: 'POST', body: input });
  },
};
