import path from 'node:path';
import { SHIP_VERSION } from '../../shared/types.js';
import { GroupStore } from '../group-store.js';
import { capabilitiesFor } from '../route-guards.js';
import type { AgentOperationDependencies, OperationHandlers } from './contracts.js';

export function lifecycleOperations(d: AgentOperationDependencies): Pick<OperationHandlers, 'status' | 'listJobs'> {
  return {
    async status(_input, role) {
      return { role: d.role, version: SHIP_VERSION, workRoot: d.workRoot, docker: await d.dockerOk(),
        activeJobs: d.jobs.activeCount(), auth: { role, capabilities: capabilitiesFor(role) },
        ...(role === 'runtime' || role === 'both' ? { apps: await d.releases.list(),
          groups: await new GroupStore(path.join(d.workRoot, 'apps')).list() } : {}) };
    },
    async listJobs(input, role) {
      const jobs = d.jobs.list(input.operationPrefix, role);
      await Promise.all(jobs.map(job => d.jobs.flush(job.id)));
      return jobs;
    },
  };
}
