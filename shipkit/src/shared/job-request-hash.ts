import { createHash } from 'node:crypto';
import type { JobType } from './job-protocol.js';
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, item]) => [name, canonical(item)]));
  return value;
}
/** Preserve the durable JobOperations hash algorithm and its historical byte representation. */
export function jobRequestHash(type: JobType, input: unknown): string {
  let request = input;
  if (request && typeof request === 'object' && !Array.isArray(request)) {
    const { operationId: _operationId, ...payload } = request as Record<string, unknown>; request = payload;
  }
  return createHash('sha256').update(JSON.stringify(canonical({ type, request }))).digest('hex');
}
