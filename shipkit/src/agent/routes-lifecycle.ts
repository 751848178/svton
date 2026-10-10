// Read-side routes: health, self-authenticated status (reports the CALLER's
// effective permissions, M2-04) and job polling.

import path from 'node:path';
import { SHIP_VERSION, type AgentStatus } from '../shared/types.js';
import { GroupStore } from './group-store.js';
import { HttpFail } from './http-fail.js';
import type { Route, RouteCtx, RouteDeps } from './route-types.js';
import { capabilitiesFor } from './route-guards.js';
import { cursorLog } from './routes-job-control.js';
import { validOperationId } from './job-operations.js';
import { jobReadRole, readJob } from './job-read.js';

export function lifecycleRoutes(d: RouteDeps): Route[] {
  return [
    { method: 'GET', re: /^\/health$/, roles: [], open: true, handler: async () => ({ status: 200, body: { ok: true, role: d.role, version: SHIP_VERSION, docker: await d.dockerOk() } }) },

    // M2-04: the status body reports what THIS credential may do. Machine role stays
    // as `role`; clients must gate on `auth`, not on `role`.
    { method: 'GET', re: /^\/api\/status$/, roles: ['builder', 'runtime'], handler: async (ctx: RouteCtx) => {
      const effective = ctx.auth?.role ?? d.role;
      const status: AgentStatus = {
        role: d.role,
        version: SHIP_VERSION,
        workRoot: d.workRoot,
        docker: await d.dockerOk(),
        activeJobs: d.jobs.activeCount(),
        auth: { role: effective, capabilities: capabilitiesFor(effective) },
      };
      if (d.role === 'runtime' || d.role === 'both') {
        status.apps = await d.releases.list();
        status.groups = await new GroupStore(path.join(d.workRoot, 'apps')).list();
      }
      return { status: 200, body: status };
    } },

    { method: 'GET', re: /^\/api\/jobs$/, roles: ['builder', 'runtime'], handler: async (ctx) => {
      const prefix = ctx.query.get('operationPrefix');
      if (prefix !== null && !validOperationId(prefix)) throw new HttpFail(400, 'invalid_operation', 'invalid operationPrefix');
      const jobs = d.jobs.list(prefix ?? undefined, jobReadRole(d.role, ctx.auth?.role));
      await Promise.all(jobs.map((job) => d.jobs.flush(job.id)));
      return { status: 200, body: { jobs } };
    } },

    { method: 'GET', re: /^\/api\/jobs\/([0-9a-f-]{36})$/, roles: ['builder', 'runtime'], handler: async (ctx) => {
      const job = readJob(d.jobs, ctx.params[0] ?? '', d.role, ctx.auth?.role);
      await d.jobs.flush(job.id);
      return { status: 200, body: job };
    } },

    { method: 'GET', re: /^\/api\/jobs\/([0-9a-f-]{36})\/log$/, roles: ['builder', 'runtime'], handler: async (ctx) => {
      if (ctx.query.has('offset')) return { status: 200, body: await cursorLog(d, ctx) };
      const job = readJob(d.jobs, ctx.params[0] ?? '', d.role, ctx.auth?.role);
      const tail = Number(ctx.query.get('tail') ?? 200);
      const log = (await d.jobs.readLog(job.id, Math.min(Math.max(tail, 1), 2000))) ?? '';
      return { status: 200, body: log, contentType: 'text/plain; charset=utf-8' };
    } },
  ];
}
