export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string | null;
  name: string;
  role: 'member' | 'admin';
  oauthProvider: string | null;
  oauthSubject: string | null;
  stripeCustomerId: string | null;
  plan: 'free' | 'pro';
  subscriptionStatus: 'inactive' | 'active' | 'past_due' | 'canceled';
  createdAt: string;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  environment: 'dev' | 'staging' | 'prod';
  createdAt: string;
}

export interface StripeEventRecord {
  eventId: string;
  eventType: string;
  status: 'processed' | 'failed';
  userId: string | null;
  summary: string;
  processedAt: string;
}

export interface AuditLogRecord {
  id: string;
  userId: string | null;
  action: string;
  detail: string;
  createdAt: string;
}

export type NewUser = Omit<UserRecord, 'id' | 'createdAt'> & Partial<Pick<UserRecord, 'id' | 'createdAt'>>;
export type NewProject = Omit<ProjectRecord, 'id' | 'createdAt'> & Partial<Pick<ProjectRecord, 'id' | 'createdAt'>>;
export type NewAuditLog = Omit<AuditLogRecord, 'id' | 'createdAt'> & Partial<Pick<AuditLogRecord, 'id' | 'createdAt'>>;
export type BillingUpdate = Partial<Pick<UserRecord, 'stripeCustomerId' | 'plan' | 'subscriptionStatus'>>;

export interface DataStore {
  init(): Promise<void>;
  createUser(user: NewUser): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  findUserByOAuth(provider: string, subject: string): Promise<UserRecord | null>;
  findUserByStripeCustomer(customerId: string): Promise<UserRecord | null>;
  updateUserBilling(userId: string, update: BillingUpdate): Promise<UserRecord | null>;
  listProjectsByOwner(ownerId: string): Promise<ProjectRecord[]>;
  findProjectById(id: string): Promise<ProjectRecord | null>;
  createProject(project: NewProject): Promise<ProjectRecord>;
  deleteProjectByOwner(id: string, ownerId: string): Promise<boolean>;
  claimStripeEvent(record: StripeEventRecord): Promise<boolean>;
  markStripeEventStatus(eventId: string, status: StripeEventRecord['status'], summary: string): Promise<void>;
  listStripeEvents(limit?: number): Promise<StripeEventRecord[]>;
  listStripeEventsByUser(userId: string, limit?: number): Promise<StripeEventRecord[]>;
  addAuditLog(log: NewAuditLog): Promise<AuditLogRecord>;
  listAuditLogsByUser(userId: string, limit?: number): Promise<AuditLogRecord[]>;
}
