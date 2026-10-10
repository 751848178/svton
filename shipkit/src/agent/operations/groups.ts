import path from 'node:path';
import { GroupStore } from '../group-store.js';
import { assertProjectBindingForRead } from '../project-binding.js';
import { groupHistory, publicSource } from '../group-history.js';
import { runGroupDeploy } from '../handlers-group-deploy.js';
import { runGroupRollback } from '../handlers-group-rollback.js';
import { requireDocker } from '../route-guards.js';
import type { GroupStateView } from '../../shared/group-protocol.js';
import type { AgentOperationDependencies, OperationHandlers } from './contracts.js';
import { validateGroupDeploy, validateGroupRollback } from './group-validation.js';

export function groupOperations(d: AgentOperationDependencies): Pick<OperationHandlers,
  'groupState' | 'groupHistory' | 'deployGroup' | 'rollbackGroup'> {
  const store = () => new GroupStore(path.join(d.workRoot, 'apps'));
  const docker = requireDocker(d.dockerOk);
  return {
    async groupHistory(input) { return groupHistory(store(), input); },
    async groupState(input) {
      const s = store();
      await s.assertLayout(input.app);
      await assertProjectBindingForRead(s.appDir(input.app), input);
      const state = await s.loadState(input.app);
      const current = state.current ? await s.loadRelease(input.app, state.current) : null;
      const services: GroupStateView['services'] = {};
      for (const [name, entry] of Object.entries(current?.services ?? {})) {
        services[name] = { imageRef: entry.imageRef, hasEnv: entry.hasEnv, spec: entry.spec,
          ...(entry.source ? { source: publicSource(entry.source) } : {}),
          ...(entry.configRef ? { configRef: entry.configRef } : {}) };
      }
      return { schemaVersion: 2, app: input.app, current: state.current, updatedAt: state.updatedAt, services };
    },
    async deployGroup(req) {
      validateGroupDeploy(req);
      await docker();
      const job = await d.jobs.create('group-deploy', ctx => runGroupDeploy(path.join(d.workRoot, 'apps'), req, ctx.log, ctx),
        true, { operationId: req.operationId, request: req });
      return { jobId: job.id };
    },
    async rollbackGroup(req) {
      validateGroupRollback(req);
      await docker();
      const job = await d.jobs.create('group-rollback', ctx => runGroupRollback(path.join(d.workRoot, 'apps'), req, ctx.log, ctx),
        true, { operationId: req.operationId, request: req });
      return { jobId: job.id };
    },
  };
}
