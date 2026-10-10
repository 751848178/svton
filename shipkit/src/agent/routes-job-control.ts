// HTTP adapters for authenticated cancellation and durable event/log cursors.
import { isTerminalJob } from '../shared/job-protocol.js';
import type { Route, RouteCtx, RouteDeps } from './route-types.js';
import { createAgentOperations } from './operations/dispatcher.js';
import { httpOperation, queryNumber } from './operations/http-adapter.js';

export function jobControlRoutes(d: RouteDeps): Route[] {
  const operations = createAgentOperations(d);
  return [
    { method: 'POST', re: /^\/api\/jobs\/([0-9a-f-]{36})\/cancel$/, roles: ['builder', 'runtime'], handler: async ctx => {
      const result = await httpOperation(operations, ctx, 'cancelJob', {
        ...(ctx.json as Record<string, unknown> | undefined), jobId: ctx.params[0],
      });
      return { status: isTerminalJob(result.status) ? 200 : 202, body: result };
    } },
    { method: 'GET', re: /^\/api\/jobs\/([0-9a-f-]{36})\/events$/, roles: ['builder', 'runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'events', { jobId: ctx.params[0], after: queryNumber(ctx, 'after') }),
    }) },
  ];
}
/** Kept for existing callers; execution is shared with the typed logPage operation. */
export async function cursorLog(d: RouteDeps, ctx: RouteCtx) {
  return httpOperation(createAgentOperations(d), ctx, 'logPage', {
    jobId: ctx.params[0], offset: queryNumber(ctx, 'offset'), limit: queryNumber(ctx, 'limit'),
  });
}
