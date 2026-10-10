// Open health and authenticated read-side HTTP adapters.
import { SHIP_VERSION } from '../shared/types.js';
import type { Route, RouteDeps } from './route-types.js';
import { createAgentOperations } from './operations/dispatcher.js';
import { httpOperation, queryNumber } from './operations/http-adapter.js';

export function lifecycleRoutes(d: RouteDeps): Route[] {
  const operations = createAgentOperations(d);
  return [
    { method: 'GET', re: /^\/health$/, roles: [], open: true, handler: async () => ({ status: 200, body: { ok: true, role: d.role, version: SHIP_VERSION, docker: await d.dockerOk() } }) },
    { method: 'GET', re: /^\/api\/status$/, roles: ['builder', 'runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'status', {}),
    }) },
    { method: 'GET', re: /^\/api\/jobs$/, roles: ['builder', 'runtime'], handler: async ctx => ({
      status: 200, body: { jobs: await httpOperation(operations, ctx, 'listJobs', { operationPrefix: ctx.query.get('operationPrefix') ?? undefined }) },
    }) },
    { method: 'GET', re: /^\/api\/jobs\/([0-9a-f-]{36})$/, roles: ['builder', 'runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'getJob', { jobId: ctx.params[0] }),
    }) },
    { method: 'GET', re: /^\/api\/jobs\/([0-9a-f-]{36})\/log$/, roles: ['builder', 'runtime'], handler: async ctx => {
      if (ctx.query.has('offset')) return { status: 200, body: await httpOperation(operations, ctx, 'logPage', {
        jobId: ctx.params[0], offset: queryNumber(ctx, 'offset'), limit: queryNumber(ctx, 'limit'),
      }) };
      const tail = queryNumber(ctx, 'tail');
      return { status: 200, body: await httpOperation(operations, ctx, 'logTail', {
        jobId: ctx.params[0], tail: tail === undefined ? undefined : Math.min(Math.max(tail, 1), 2000),
      }), contentType: 'text/plain; charset=utf-8' };
    } },
  ];
}
