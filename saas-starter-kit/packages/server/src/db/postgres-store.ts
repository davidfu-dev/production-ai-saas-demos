import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool, type QueryResultRow } from 'pg';
import type { AuditLogRecord, BillingUpdate, DataStore, NewAuditLog, NewProject, NewUser, ProjectRecord, StripeEventRecord, UserRecord } from './store.js';

const userColumns = 'id, email, password_hash, name, role, oauth_provider, oauth_subject, stripe_customer_id, plan, subscription_status, created_at';
const projectColumns = 'id, owner_id, name, environment, created_at';
const eventColumns = 'event_id, event_type, status, user_id, summary, processed_at';
const auditColumns = 'id, user_id, action, detail, created_at';

function iso(value: Date | string): string { return value instanceof Date ? value.toISOString() : value; }
function user(row: QueryResultRow): UserRecord {
  return { id: row.id, email: row.email, passwordHash: row.password_hash, name: row.name, role: row.role, oauthProvider: row.oauth_provider, oauthSubject: row.oauth_subject, stripeCustomerId: row.stripe_customer_id, plan: row.plan, subscriptionStatus: row.subscription_status, createdAt: iso(row.created_at) };
}
function project(row: QueryResultRow): ProjectRecord {
  return { id: row.id, ownerId: row.owner_id, name: row.name, environment: row.environment, createdAt: iso(row.created_at) };
}
function event(row: QueryResultRow): StripeEventRecord {
  return { eventId: row.event_id, eventType: row.event_type, status: row.status, userId: row.user_id, summary: row.summary, processedAt: iso(row.processed_at) };
}
function audit(row: QueryResultRow): AuditLogRecord {
  return { id: row.id, userId: row.user_id, action: row.action, detail: row.detail, createdAt: iso(row.created_at) };
}

export class PostgresStore implements DataStore {
  private readonly pool: Pool;

  constructor(databaseUrl: string | Pool) {
    this.pool = typeof databaseUrl === 'string' ? new Pool({ connectionString: databaseUrl }) : databaseUrl;
  }

  async init(): Promise<void> {
    const schemaUrl = new URL('./schema.sql', import.meta.url);
    const schema = await readFile(schemaUrl, 'utf8').catch(() => readFile(fileURLToPath(new URL('../../../src/db/schema.sql', import.meta.url)), 'utf8'));
    await this.pool.query(schema);
  }

  async close(): Promise<void> { await this.pool.end(); }

  async createUser(input: NewUser): Promise<UserRecord> {
    const result = await this.pool.query(`INSERT INTO users (${userColumns}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${userColumns}`,
      [input.id || randomUUID(), input.email.trim().toLowerCase(), input.passwordHash, input.name, input.role, input.oauthProvider, input.oauthSubject, input.stripeCustomerId, input.plan, input.subscriptionStatus, input.createdAt || new Date().toISOString()]);
    return user(result.rows[0]!);
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.pool.query(`SELECT ${userColumns} FROM users WHERE email = $1`, [email.trim().toLowerCase()]);
    return result.rows[0] ? user(result.rows[0]) : null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const result = await this.pool.query(`SELECT ${userColumns} FROM users WHERE id = $1`, [id]);
    return result.rows[0] ? user(result.rows[0]) : null;
  }

  async findUserByOAuth(provider: string, subject: string): Promise<UserRecord | null> {
    const result = await this.pool.query(`SELECT ${userColumns} FROM users WHERE oauth_provider = $1 AND oauth_subject = $2`, [provider, subject]);
    return result.rows[0] ? user(result.rows[0]) : null;
  }

  async findUserByStripeCustomer(customerId: string): Promise<UserRecord | null> {
    const result = await this.pool.query(`SELECT ${userColumns} FROM users WHERE stripe_customer_id = $1`, [customerId]);
    return result.rows[0] ? user(result.rows[0]) : null;
  }

  async updateUserBilling(userId: string, update: BillingUpdate): Promise<UserRecord | null> {
    const result = await this.pool.query(`UPDATE users SET stripe_customer_id = COALESCE($2, stripe_customer_id), plan = COALESCE($3, plan), subscription_status = COALESCE($4, subscription_status) WHERE id = $1 RETURNING ${userColumns}`,
      [userId, update.stripeCustomerId ?? null, update.plan ?? null, update.subscriptionStatus ?? null]);
    return result.rows[0] ? user(result.rows[0]) : null;
  }

  async listProjectsByOwner(ownerId: string): Promise<ProjectRecord[]> {
    const result = await this.pool.query(`SELECT ${projectColumns} FROM projects WHERE owner_id = $1 ORDER BY created_at DESC, id DESC`, [ownerId]);
    return result.rows.map(project);
  }

  async findProjectById(id: string): Promise<ProjectRecord | null> {
    const result = await this.pool.query(`SELECT ${projectColumns} FROM projects WHERE id = $1`, [id]);
    return result.rows[0] ? project(result.rows[0]) : null;
  }

  async createProject(input: NewProject): Promise<ProjectRecord> {
    const result = await this.pool.query(`INSERT INTO projects (${projectColumns}) VALUES ($1,$2,$3,$4,$5) RETURNING ${projectColumns}`,
      [input.id || randomUUID(), input.ownerId, input.name, input.environment, input.createdAt || new Date().toISOString()]);
    return project(result.rows[0]!);
  }

  async deleteProjectByOwner(id: string, ownerId: string): Promise<boolean> {
    const result = await this.pool.query('DELETE FROM projects WHERE id = $1 AND owner_id = $2', [id, ownerId]);
    return (result.rowCount || 0) > 0;
  }

  async claimStripeEvent(record: StripeEventRecord): Promise<boolean> {
    const result = await this.pool.query('INSERT INTO stripe_events (event_id, event_type, status, user_id, summary, processed_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING RETURNING event_id',
      [record.eventId, record.eventType, record.status, record.userId, record.summary, record.processedAt]);
    return (result.rowCount || 0) > 0;
  }

  async markStripeEventStatus(eventId: string, status: StripeEventRecord['status'], summary: string): Promise<void> {
    await this.pool.query('UPDATE stripe_events SET status = $2, summary = $3 WHERE event_id = $1', [eventId, status, summary]);
  }

  async listStripeEvents(limit = 20): Promise<StripeEventRecord[]> {
    const result = await this.pool.query(`SELECT ${eventColumns} FROM stripe_events ORDER BY processed_at DESC, event_id DESC LIMIT $1`, [limit]);
    return result.rows.map(event);
  }

  async listStripeEventsByUser(userId: string, limit = 20): Promise<StripeEventRecord[]> {
    const result = await this.pool.query(`SELECT ${eventColumns} FROM stripe_events WHERE user_id = $1 ORDER BY processed_at DESC, event_id DESC LIMIT $2`, [userId, limit]);
    return result.rows.map(event);
  }

  async addAuditLog(input: NewAuditLog): Promise<AuditLogRecord> {
    const result = await this.pool.query(`INSERT INTO audit_logs (${auditColumns}) VALUES ($1,$2,$3,$4,$5) RETURNING ${auditColumns}`,
      [input.id || randomUUID(), input.userId, input.action, input.detail, input.createdAt || new Date().toISOString()]);
    return audit(result.rows[0]!);
  }

  async listAuditLogsByUser(userId: string, limit = 20): Promise<AuditLogRecord[]> {
    const result = await this.pool.query(`SELECT ${auditColumns} FROM audit_logs WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`, [userId, limit]);
    return result.rows.map(audit);
  }
}
