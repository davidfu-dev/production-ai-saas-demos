import type { Request, RequestHandler } from 'express';
import { SESSION_COOKIE_NAME, verifySessionToken } from '../auth/session.js';
import type { AppConfig } from '../config.js';
import type { DataStore, ProjectRecord, UserRecord } from '../db/store.js';

declare global {
  namespace Express {
    interface Request { user?: UserRecord }
  }
}

function sessionToken(req: Request): string | null {
  const pair = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!pair) return null;
  try { return decodeURIComponent(pair.slice(SESSION_COOKIE_NAME.length + 1)); }
  catch { return null; }
}

export function requireAuth(config: AppConfig, store: DataStore): RequestHandler {
  return (req, res, next) => {
    const token = sessionToken(req);
    const session = token && verifySessionToken(token, config.sessionSecret);
    if (!session) { res.status(401).json({ error: 'Authentication required' }); return; }
    void store.findUserById(session.uid).then(user => {
      if (!user) { res.status(401).json({ error: 'Authentication required' }); return; }
      req.user = user;
      next();
    }).catch(next);
  };
}

export function ownsProject(project: ProjectRecord | null, user: UserRecord): project is ProjectRecord {
  return project !== null && project.ownerId === user.id;
}

export function requireProjectOwner(store: DataStore): RequestHandler {
  return (req, res, next) => {
    if (!req.user) { res.status(401).json({ error: 'Authentication required' }); return; }
    void store.findProjectById(req.params.id || '').then(project => {
      if (!ownsProject(project, req.user!)) { res.status(404).json({ error: 'Project not found' }); return; }
      res.locals.project = project;
      next();
    }).catch(next);
  };
}

export async function canCreateProject(store: DataStore, user: UserRecord): Promise<boolean> {
  return user.plan === 'pro' || (await store.listProjectsByOwner(user.id)).length < 3;
}

export function requireProjectQuota(store: DataStore): RequestHandler {
  return (req, res, next) => {
    if (!req.user) { res.status(401).json({ error: 'Authentication required' }); return; }
    void canCreateProject(store, req.user).then(allowed => {
      if (!allowed) { res.status(403).json({ error: 'Free plan is limited to 3 projects', code: 'PLAN_LIMIT_REACHED' }); return; }
      next();
    }).catch(next);
  };
}
