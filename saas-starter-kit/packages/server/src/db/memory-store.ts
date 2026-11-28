import { randomUUID } from 'node:crypto';
import type { AuditLogRecord, BillingUpdate, DataStore, NewAuditLog, NewProject, NewUser, ProjectRecord, StripeEventRecord, UserRecord } from './store.js';

export class MemoryStore implements DataStore {
  private readonly users = new Map<string, UserRecord>();
  private readonly projects = new Map<string, ProjectRecord>();
  private readonly stripeEvents = new Map<string, StripeEventRecord>();
  private readonly auditLogs = new Map<string, AuditLogRecord>();

  async init(): Promise<void> {}

  async createUser(user: NewUser): Promise<UserRecord> {
    const email = user.email.trim().toLowerCase();
    if (await this.findUserByEmail(email)) throw new Error('Email already exists');
    const record: UserRecord = { ...user, email, id: user.id || randomUUID(), createdAt: user.createdAt || new Date().toISOString() };
    this.users.set(record.id, record);
    return { ...record };
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    return this.copy([...this.users.values()].find(user => user.email === email.trim().toLowerCase()));
  }

  async findUserById(id: string): Promise<UserRecord | null> { return this.copy(this.users.get(id)); }

  async findUserByOAuth(provider: string, subject: string): Promise<UserRecord | null> {
    return this.copy([...this.users.values()].find(user => user.oauthProvider === provider && user.oauthSubject === subject));
  }

  async findUserByStripeCustomer(customerId: string): Promise<UserRecord | null> {
    return this.copy([...this.users.values()].find(user => user.stripeCustomerId === customerId));
  }

  async updateUserBilling(userId: string, update: BillingUpdate): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    const updated = { ...user, ...update };
    this.users.set(userId, updated);
    return { ...updated };
  }

  async listProjectsByOwner(ownerId: string): Promise<ProjectRecord[]> {
    return [...this.projects.values()].filter(project => project.ownerId === ownerId).map(project => ({ ...project }));
  }

  async findProjectById(id: string): Promise<ProjectRecord | null> { return this.copy(this.projects.get(id)); }

  async createProject(project: NewProject): Promise<ProjectRecord> {
    const record: ProjectRecord = { ...project, id: project.id || randomUUID(), createdAt: project.createdAt || new Date().toISOString() };
    this.projects.set(record.id, record);
    return { ...record };
  }

  async deleteProjectByOwner(id: string, ownerId: string): Promise<boolean> {
    if (this.projects.get(id)?.ownerId !== ownerId) return false;
    return this.projects.delete(id);
  }

  async claimStripeEvent(record: StripeEventRecord): Promise<boolean> {
    if (this.stripeEvents.has(record.eventId)) return false;
    this.stripeEvents.set(record.eventId, { ...record });
    return true;
  }

  async markStripeEventStatus(eventId: string, status: StripeEventRecord['status'], summary: string): Promise<void> {
    const record = this.stripeEvents.get(eventId);
    if (record) this.stripeEvents.set(eventId, { ...record, status, summary });
  }

  async listStripeEvents(limit = 20): Promise<StripeEventRecord[]> {
    return [...this.stripeEvents.values()].sort((a, b) => b.processedAt.localeCompare(a.processedAt)).slice(0, limit).map(record => ({ ...record }));
  }

  async listStripeEventsByUser(userId: string, limit = 20): Promise<StripeEventRecord[]> {
    return [...this.stripeEvents.values()].filter(record => record.userId === userId).sort((a, b) => b.processedAt.localeCompare(a.processedAt)).slice(0, limit).map(record => ({ ...record }));
  }

  async addAuditLog(log: NewAuditLog): Promise<AuditLogRecord> {
    const record: AuditLogRecord = { ...log, id: log.id || randomUUID(), createdAt: log.createdAt || new Date().toISOString() };
    this.auditLogs.set(record.id, record);
    return { ...record };
  }

  async listAuditLogsByUser(userId: string, limit = 20): Promise<AuditLogRecord[]> {
    return [...this.auditLogs.values()].filter(log => log.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(log => ({ ...log }));
  }

  private copy<T extends object>(record: T | undefined): T | null { return record ? { ...record } : null; }
}
