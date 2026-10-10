// Shared failure reporting for agent jobs (F04/F28): recovery-aware exit codes + bounded log tails.

import { setTimeout as delay } from 'node:timers/promises';
import { AgentClient, type AgentPorts } from '../client/agent-client.js';
import { AgentTransportError } from '../client/transport-error.js';
import { isTerminalJob } from '../shared/job-protocol.js';
import type { Job } from '../shared/types.js';
import type { Logger } from '../shared/log.js';
import type { BuilderHandle } from '../providers/provider.js';
import { CliError } from './errors.js';

export interface Recovery {
  attempted: boolean;
  succeeded: boolean;
  target: string | null;
}

export function recoveryExitCode(label: string, recovery: Recovery | undefined): number {
  if (label === 'deploy' && recovery?.attempted) return recovery.succeeded ? 5 : 6;
  return 4;
}

async function pollJob(client: AgentClient, handle: BuilderHandle, jobId: string, label: string, log: Logger, timeoutMs: number): Promise<Job> {
  const deadline = Date.now() + timeoutMs;
  let last: Job | undefined;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`job ${jobId} did not complete within ${timeoutMs}ms`);
    const job = await client.call(handle, 'getJob', { jobId }, Math.min(20_000, remaining));
    await log.observeJob?.({ handle, jobId, label, job });
    if (isTerminalJob(job.status)) return job;
    if (!last || last.status !== job.status) log.info(`${label} ${job.status}`, { jobId });
    last = job;
    try { await delay(Math.min(2000, Math.max(0, deadline - Date.now())), undefined, { signal: client.ports.agentSignal }); }
    catch { throw new AgentTransportError('REQUEST_ABORTED', 'delivery-unknown'); }
  }
}
async function logTail(client: AgentClient, handle: BuilderHandle, jobId: string): Promise<string> {
  try { return (await client.call(handle, 'logTail', { jobId, tail: 40 }, 8000)).slice(0, 200_000); }
  catch { return ''; }
}

export async function waitAndReport(handle: BuilderHandle, jobId: string, label: string, log: Logger, timeoutMs: number, ports: AgentPorts = {}): Promise<Job> {
  const client = new AgentClient(ports);
  let job: Job;
  try {
    await log.observeJob?.({ handle, jobId, label });
    job = await pollJob(client, handle, jobId, label, log, timeoutMs);
    await log.observeJob?.({ handle, jobId, label, job, final: true });
  } catch (e) {
    log.error(`${label} wait failed`, { error: (e as Error).message });
    const tail = await logTail(client, handle, jobId);
    if (tail) log.error(`${label} log tail:\n${tail.trim()}`);
    const error = e as Error & { archiveIncomplete?: boolean };
    throw Object.assign(new CliError(`${label} failed: ${error.message}`, 4),
      { ...(error.archiveIncomplete ? { archiveIncomplete: true } : {}), cause: e });
  }
  if (job.status === 'cancelled') {
    const error = new Error(`${label} job cancelled`);
    Object.assign(error, { cancelled: true, job });
    throw error;
  }
  if (job.status === 'failed') {
    const tail = await logTail(client, handle, jobId);
    if (tail) log.error(`${label} log tail:\n${tail.trim()}`);
    const recovery = (job.result as { recovery?: Recovery } | undefined)?.recovery;
    let extra = '';
    if (label === 'deploy' && recovery?.attempted) {
      extra = recovery.succeeded
        ? `; recovered to previous version ${recovery.target}`
        : `; recovery to ${recovery.target ?? '(no previous version)'} FAILED — app may be down, inspect the agent job log`;
    }
    throw Object.assign(new CliError(`${label} job failed: ${job.error ?? 'unknown error'}${extra}`, recoveryExitCode(label, recovery)), { job });
  }
  return job;
}
