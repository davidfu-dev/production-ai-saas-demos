import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type { DataStore, ProjectRecord } from '../db/store.js';
import { requireAuth, requireProjectOwner, requireProjectQuota } from '../middleware/auth.js';

const ENVIRONMENTS: ProjectRecord['environment'][] = ['dev', 'staging', 'prod'];
const FREE_PLAN_PROJECT_LIMIT = 3;

function isEnvironment(value: unknown): value is ProjectRecord['environment'] {
  return typeof value === 'string' && (ENVIRONMENTS as string[]).includes(value);
}

export function createProjectsRouter(config: AppConfig, store: DataStore): Router {
  const router = Router();
  router.use(requireAuth(config, store));

  router.get('/', async (req, res, next) => {
    try {
      const projects = await store.listProjectsByOwner(req.user!.id);
      res.status(200).json({
        projects,
        quota: { plan: req.user!.plan, limit: req.user!.plan === 'pro' ? null : FREE_PLAN_PROJECT_LIMIT, used: projects.length },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', requireProjectQuota(store), async (req, res, next) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const environment = req.body?.environment ?? 'dev';
      if (!name) {
        res.status(400).json({ error: 'Project name is required' });
        return;
      }
      if (name.length > 80) {
        res.status(400).json({ error: 'Project name must be 80 characters or fewer' });
        return;
      }
      if (!isEnvironment(environment)) {
        res.status(400).json({ error: 'Environment must be one of dev, staging, prod' });
        return;
      }
      const project = await store.createProject({ ownerId: req.user!.id, name, environment });
      await store.addAuditLog({ userId: req.user!.id, action: 'project.create', detail: `Created project ${project.name} (${project.environment})` });
      res.status(201).json({ project });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id', requireProjectOwner(store), (_req, res) => {
    res.status(200).json({ project: res.locals.project as ProjectRecord });
  });

  router.delete('/:id', requireProjectOwner(store), async (req, res, next) => {
    try {
      const project = res.locals.project as ProjectRecord;
      const deleted = await store.deleteProjectByOwner(project.id, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      await store.addAuditLog({ userId: req.user!.id, action: 'project.delete', detail: `Deleted project ${project.name}` });
      res.status(200).json({ ok: true, deletedId: project.id });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
