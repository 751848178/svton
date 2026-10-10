// Multi-service HTTP adapters; group operations preserve read-only planning and durable mutations.
import type { Route, RouteDeps } from './route-types.js';
import { createAgentOperations } from './operations/dispatcher.js';
import { httpOperation } from './operations/http-adapter.js';

export function groupRoutes(d: RouteDeps): Route[] {
  const operations = createAgentOperations(d);
  return [
    { method: 'GET', re: /^\/api\/group-history$/, roles: ['runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'groupHistory', {
        app: ctx.query.get('app'), project: ctx.query.get('project'), env: ctx.query.get('env'),
      }),
    }) },
    { method: 'GET', re: /^\/api\/group-state$/, roles: ['runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'groupState', {
        app: ctx.query.get('app'), project: ctx.query.get('project'), env: ctx.query.get('env'),
      }),
    }) },
    { method: 'POST', re: /^\/api\/deploy-group$/, roles: ['runtime'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'deployGroup', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/rollback-group$/, roles: ['runtime'], handler: async ctx => ({
      status: 202, body: await httpOperation(operations, ctx, 'rollbackGroup', ctx.json),
    }) },
  ];
}
