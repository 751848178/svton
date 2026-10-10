// Typed Job access shared by HTTP reads/control and future operation dispatch.
import type { AgentRole, Job } from '../shared/types.js';
import type { JobStore } from './jobs.js';
import { HttpFail } from './http-fail.js';
import { canReadJob, jobRole } from './job-role.js';

const ROLES = new Set<AgentRole>(['builder', 'runtime', 'both']);
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A credential cannot grant a role absent from the actual Agent. */
export function jobReadRole(machineRole: AgentRole, callerRole: AgentRole | undefined): AgentRole {
  if (!callerRole || !ROLES.has(callerRole) || !ROLES.has(machineRole)
    || (machineRole !== 'both' && callerRole !== 'both' && machineRole !== callerRole)) {
    throw new HttpFail(403, 'wrong_role', 'job credentials do not match this agent role');
  }
  return machineRole === 'both' ? callerRole : machineRole;
}

export function readJob(jobs: Pick<JobStore, 'get'>, jobId: string,
  machineRole: AgentRole, callerRole: AgentRole | undefined): Job {
  const role = jobReadRole(machineRole, callerRole);
  if (typeof jobId !== 'string' || jobId.length !== 36 || !JOB_ID_RE.test(jobId)) {
    throw new HttpFail(404, 'job_not_found', 'job does not exist');
  }
  const job = jobs.get(jobId);
  if (!job) throw new HttpFail(404, 'job_not_found', 'job does not exist');
  if (!canReadJob(job, role)) throw new HttpFail(403, 'wrong_role', `job requires ${jobRole(job)} credentials`);
  return job;
}
