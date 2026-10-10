import { readJob } from '../job-read.js';
import { HttpFail } from '../http-fail.js';
import type { AgentRole } from '../../shared/types.js';
import type { AgentOperationDependencies, OperationHandlers } from './contracts.js';

export function jobOperations(d: AgentOperationDependencies): Pick<OperationHandlers, 'getJob' | 'logTail' | 'logPage' | 'events' | 'cancelJob'> {
  const job = (jobId: string, role: AgentRole) => readJob(d.jobs, jobId, d.role, role);
  return {
    async getJob(input, role) {
      const found = job(input.jobId, role);
      await d.jobs.flush(found.id);
      return found;
    },
    async logTail(input, role) { return (await d.jobs.readLog(job(input.jobId, role).id, input.tail ?? 200)) ?? ''; },
    async logPage(input, role) {
      const found = job(input.jobId, role);
      try { return await d.jobs.logPage(found.id, input.offset ?? 0, input.limit ?? 131072); }
      catch { throw new HttpFail(400, 'bad_cursor', 'invalid log cursor'); }
    },
    async events(input, role) { return d.jobs.events(job(input.jobId, role).id, input.after ?? 0); },
    async cancelJob(input, role) { return d.jobs.cancel(job(input.jobId, role).id, input.reason); },
  };
}
