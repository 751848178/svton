import path from 'node:path';
import { HttpFail } from '../http-fail.js';
import { runBuild } from '../handlers-build.js';
import { runPush } from '../handlers-push.js';
import { runDeploy, runRollback } from '../handlers-deploy.js';
import { executeImageGc, planImageGc, previewImageGc } from '../gc.js';
import { requireDocker } from '../route-guards.js';
import type { AgentOperationDependencies, OperationHandlers } from './contracts.js';

export function imageOperations(d: AgentOperationDependencies): Pick<OperationHandlers,
  'build' | 'push' | 'deploySingle' | 'rollbackSingle' | 'gcPreview' | 'gcExecute'> {
  const docker = requireDocker(d.dockerOk);
  return {
    async build(req) {
      await docker();
      const job = await d.jobs.create('build', ctx => runBuild(d.workRoot, req, ctx.log, ctx), true,
        { operationId: req.operationId, request: req });
      return { jobId: job.id };
    },
    async push(req) {
      if (!req.registry && !process.env.SHIP_REGISTRY) throw new HttpFail(400, 'registry_missing', 'pass registry in the request or set SHIP_REGISTRY on the builder');
      await docker();
      const job = await d.jobs.create('push', ctx => runPush(req, ctx.log, d.workRoot, ctx), true,
        { operationId: req.operationId, request: req });
      return { jobId: job.id };
    },
    async deploySingle(req) {
      if (/\s/.test(req.imageRef)) throw new HttpFail(400, 'bad_request', 'imageRef required (no whitespace)');
      await docker();
      const job = await d.jobs.create('deploy', ctx => runDeploy(path.join(d.workRoot, 'apps'), req, ctx.log));
      return { jobId: job.id };
    },
    async rollbackSingle(req) {
      await docker();
      const job = await d.jobs.create('rollback', ctx => runRollback(path.join(d.workRoot, 'apps'), req, ctx.log));
      return { jobId: job.id };
    },
    async gcPreview() { return { mode: 'preview', ...await previewImageGc(path.join(d.workRoot, 'apps')) }; },
    async gcExecute() {
      const appsRoot = path.join(d.workRoot, 'apps');
      const job = await d.jobs.create('gc', async ctx => {
        const plan = await planImageGc(appsRoot);
        return { mode: 'execute', candidates: plan.candidates.length, ...await executeImageGc(appsRoot, plan, ctx.log) };
      });
      return { jobId: job.id };
    },
  };
}
