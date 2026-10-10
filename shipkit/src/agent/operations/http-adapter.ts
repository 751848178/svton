import type { AgentOperationInput, JsonAgentOperation } from '../../shared/agent-operations/operation-contracts.js';
import { HttpFail } from '../http-fail.js';
import type { RouteCtx } from '../route-types.js';
import type { AgentOperationContext, AgentOperations } from './contracts.js';

export function httpOperationContext(ctx: RouteCtx): AgentOperationContext {
  if (!ctx.auth) throw new HttpFail(403, 'wrong_role', 'authenticated agent credentials required');
  return { role: ctx.auth.role, compatibility: 'legacy-http' };
}
export function httpOperation<K extends JsonAgentOperation>(operations: AgentOperations, ctx: RouteCtx,
  operation: K, input: unknown) {
  return operations.dispatch(httpOperationContext(ctx), operation, input as AgentOperationInput[K]);
}
/** Preserve numeric query conversion while the shared operation validator owns bounds. */
export function queryNumber(ctx: RouteCtx, key: string): number | undefined {
  return ctx.query.has(key) ? Number(ctx.query.get(key)) : undefined;
}
