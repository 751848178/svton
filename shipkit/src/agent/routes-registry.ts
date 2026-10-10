// Role-targeted registry HTTP adapters; credentials never appear in replies.
import { HttpFail } from './http-fail.js';
import type { Route, RouteDeps } from './route-types.js';
import { createAgentOperations } from './operations/dispatcher.js';
import { httpOperation } from './operations/http-adapter.js';

export function registryRoutes(d: RouteDeps): Route[] {
  const operations = createAgentOperations(d);
  return [
    { method: 'PUT', re: /^\/api\/registry-creds$/, roles: ['builder', 'runtime'], handler: async ctx => ({
      status: 200, body: await httpOperation(operations, ctx, 'registryCredentials', ctx.json),
    }) },
    { method: 'POST', re: /^\/api\/verify\/registry$/, roles: ['builder', 'runtime'], handler: async ctx => {
      const req = ctx.json as { mode?: unknown } | undefined;
      if (!req || (req.mode !== 'push' && req.mode !== 'pull')) throw new HttpFail(400, 'bad_request', 'mode must be push|pull');
      return { status: 202, body: await httpOperation(operations, ctx,
        req.mode === 'push' ? 'registryVerifyPush' : 'registryVerifyPull', ctx.json) };
    } },
  ];
}
