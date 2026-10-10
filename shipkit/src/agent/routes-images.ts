// HTTP request adapters; typed operations own validation and lifecycle execution.
import type { Route, RouteDeps } from './route-types.js';
import { createAgentOperations } from './operations/dispatcher.js';
import { httpOperation, httpOperationContext } from './operations/http-adapter.js';

export function imageRoutes(d: RouteDeps): Route[] {
  const operations = createAgentOperations(d);
  return [
    { method: 'POST', re: /^\/api\/sources$/, roles: ['builder'], raw: true, handler: async ctx => ({
      status: 201, body: await operations.uploadSource(httpOperationContext(ctx), ctx.req),
    }) },
    { method: 'POST', re: /^\/api\/build$/, roles: ['builder'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'build', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/push$/, roles: ['builder'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'push', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/deploy$/, roles: ['runtime'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'deploySingle', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/rollback$/, roles: ['runtime'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'rollbackSingle', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/gc$/, roles: ['runtime'], handler: async ctx => {
      if ((ctx.json as { dryRun?: unknown } | undefined)?.dryRun === false) {
        return { status: 202, body: await httpOperation(operations, ctx, 'gcExecute', ctx.json) };
      }
      return { status: 200, body: await httpOperation(operations, ctx, 'gcPreview', ctx.json) };
    } },
  ];
}
