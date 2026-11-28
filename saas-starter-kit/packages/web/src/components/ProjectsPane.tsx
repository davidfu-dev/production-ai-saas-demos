import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api';
import type { Environment, Plan, Project, ProjectQuota } from '../types';

interface ProjectsPaneProps {
  plan: Plan;
  onPlanLimitReached: () => void;
  onProjectsChanged: () => void;
}

const ENVIRONMENTS: Environment[] = ['dev', 'staging', 'prod'];
const FREE_PLAN_LIMIT = 3;

function environmentTagClass(environment: Environment): string {
  if (environment === 'prod') return 'tag tag--error';
  if (environment === 'staging') return 'tag tag--warning';
  return 'tag tag--neutral';
}

export function ProjectsPane({ plan, onPlanLimitReached, onProjectsChanged }: ProjectsPaneProps) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [quota, setQuota] = useState<ProjectQuota>({ plan, limit: plan === 'pro' ? null : FREE_PLAN_LIMIT, used: 0 });
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<Environment>('dev');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listProjects();
      setProjects(result.projects);
      setQuota(result.quota);
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Unable to load projects.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLimitReached(false);
    void load();
  }, [load, plan]);

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Project name is required.');
      return;
    }
    setPending(true);
    setError(null);
    setNotice(null);
    setLimitReached(false);
    try {
      const result = await api.createProject(trimmed, environment);
      setProjects(current => [result.project, ...current]);
      setQuota(current => ({ ...current, used: current.used + 1 }));
      setName('');
      setNotice(`Created ${result.project.name} (${result.project.environment}).`);
      onProjectsChanged();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'PLAN_LIMIT_REACHED') {
        setLimitReached(true);
        setError(caught.message);
        onPlanLimitReached();
      } else if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError('Unable to create project.');
      }
    } finally {
      setPending(false);
    }
  }

  async function deleteProject(project: Project) {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await api.deleteProject(project.id);
      setProjects(current => current.filter(entry => entry.id !== project.id));
      setQuota(current => ({ ...current, used: Math.max(0, current.used - 1) }));
      setLimitReached(false);
      setNotice(`Deleted ${project.name}.`);
      onProjectsChanged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Unable to delete project.');
    } finally {
      setPending(false);
    }
  }

  const limit = quota.limit;
  const used = quota.used;
  const unlimited = limit === null;
  const segments = unlimited ? 0 : limit;
  const atLimit = !unlimited && used >= limit;

  return (
    <section className="panel" aria-label="Tenant projects">
      <div className="panel__header">
        <div>
          <h2 className="panel__title">Tenant projects</h2>
          <span className="panel__subtitle">Scoped to your account by ownerId</span>
        </div>
        <span className={plan === 'pro' ? 'tag tag--accent' : 'tag tag--neutral'}>{plan === 'pro' ? 'PRO' : 'FREE'}</span>
      </div>

      <div className="quota">
        <div className="quota__row">
          <span className="quota__label">Project quota</span>
          <span className="quota__value">{unlimited ? `${used} / Unlimited` : `${used} / ${limit}`}</span>
        </div>
        {unlimited ? (
          <span className="small muted">Pro plan: unlimited projects.</span>
        ) : (
          <div className="quota__track" role="img" aria-label={`${used} of ${limit} projects used`}>
            {Array.from({ length: segments }, (_value, index) => (
              <span
                key={index}
                className={
                  index < used
                    ? atLimit
                      ? 'quota__segment quota__segment--filled quota__segment--full'
                      : 'quota__segment quota__segment--filled'
                    : 'quota__segment'
                }
              />
            ))}
          </div>
        )}
      </div>

      <form className="project-form" onSubmit={createProject}>
        <div className="field">
          <label className="field__label" htmlFor="project-name">New project</label>
          <input
            id="project-name"
            className="input"
            type="text"
            maxLength={80}
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="api-gateway"
            disabled={pending}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="project-env">Environment</label>
          <select
            id="project-env"
            className="select"
            value={environment}
            onChange={event => setEnvironment(event.target.value as Environment)}
            disabled={pending}
          >
            {ENVIRONMENTS.map(entry => (
              <option key={entry} value={entry}>{entry}</option>
            ))}
          </select>
        </div>
        <button className="button" type="submit" disabled={pending || atLimit}>
          {pending ? <span className="spinner" aria-hidden="true" /> : null}
          Create
        </button>
      </form>

      <div className="panel__body">
        {error ? (
          <div className="alert alert--error" role="alert">
            <span className="alert__title">{limitReached ? 'Plan limit reached (403 PLAN_LIMIT_REACHED)' : 'Request rejected'}</span>
            <span className="alert__detail">{error}</span>
            {limitReached ? (
              <span className="alert__detail">
                Free plan allows {FREE_PLAN_LIMIT} projects. Delete one project or upgrade to Pro from the billing panel.
              </span>
            ) : null}
          </div>
        ) : null}
        {notice ? (
          <div className="alert alert--success" role="status">
            <span className="alert__title">Done</span>
            <span className="alert__detail">{notice}</span>
          </div>
        ) : null}
        {atLimit && !error ? (
          <div className="alert alert--warning" role="status">
            <span className="alert__title">Free plan quota reached</span>
            <span className="alert__detail">Delete a project or upgrade to Pro to create more.</span>
          </div>
        ) : null}
      </div>

      <div className="project-list">
        {loading ? (
          <div className="loading-screen">
            <span className="spinner" aria-hidden="true" />
            Loading projects
          </div>
        ) : projects.length === 0 ? (
          <p className="table__empty">No projects yet. Create the first one above.</p>
        ) : (
          projects.map(project => (
            <div className="project-row" key={project.id}>
              <div>
                <div className="project-row__name">{project.name}</div>
                <div className="project-row__meta">{project.id}</div>
              </div>
              <span className={environmentTagClass(project.environment)}>{project.environment}</span>
              <button
                className="button button--danger"
                type="button"
                onClick={() => void deleteProject(project)}
                disabled={pending}
              >
                Delete
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
