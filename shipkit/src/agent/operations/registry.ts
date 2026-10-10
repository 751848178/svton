import { writeRegistryCreds } from '../registry-creds.js';
import { runVerifyPull, runVerifyPush } from '../handlers-verify.js';
import { requireDocker } from '../route-guards.js';
import type { AgentOperationDependencies, OperationHandlers } from './contracts.js';

export function registryOperations(d: AgentOperationDependencies): Pick<OperationHandlers,
  'registryCredentials' | 'registryVerifyPush' | 'registryVerifyPull'> {
  const docker = requireDocker(d.dockerOk);
  return {
    async registryCredentials(req) {
      await writeRegistryCreds(d.workRoot, req.kind, { user: req.user, password: req.password });
      return { ok: true, kind: req.kind, stored: true };
    },
    async registryVerifyPush(req) {
      await docker();
      const job = await d.jobs.create('verify', ctx => runVerifyPush(d.workRoot, req, ctx.log));
      return { jobId: job.id };
    },
    async registryVerifyPull(req) {
      await docker();
      const job = await d.jobs.create('verify', ctx => runVerifyPull(d.workRoot, req, ctx.log));
      return { jobId: job.id };
    },
  };
}
