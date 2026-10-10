import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RecordingAgent } from './transport-injection.fixture.js';
import { inspectProject } from './inspect-project.js';
import { preparePlan, fetchHistory } from './prepare-plan.js';
import { executeTask } from './execute-task.js';
import { reconcileTask } from './reconcile-task.js';
import { EventSink } from './event-sink.js';
import { JobObserver } from './job-observer.js';
import type { ExecutionEvent, RemoteJobRef } from './contracts.js';
import type { PrivateProjectSnapshot } from './private-snapshot.js';

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(path.join(tmpdir(), 'shipkit-port-isolation-'));
  const previous = process.env.SHIPKIT_STATE_DIR; process.env.SHIPKIT_STATE_DIR = path.join(root, 'state');
  t.after(async () => { if (previous === undefined) delete process.env.SHIPKIT_STATE_DIR; else process.env.SHIPKIT_STATE_DIR = previous;
    await rm(root, { recursive: true, force: true }); });
  return root;
}

async function planned(root: string, agent: RecordingAgent) {
  const input = { privateSnapshot: agent.snapshot(root) };
  await writeFile(input.privateSnapshot.configPath!, 'fixture: config\n');
  let snapshot: PrivateProjectSnapshot | undefined;
  const options = { agentTransport: agent, onPrivateSnapshot: async (value: PrivateProjectSnapshot) => { snapshot = structuredClone(value); } };
  const view = await inspectProject(input, options);
  assert.equal(view.runtime.check.ok, true); assert.equal(view.builder.check?.ok, true);
  const plan = await preparePlan(input, { kind: 'release', services: ['api'], sourceMode: 'git' }, options);
  assert(snapshot); assert(!JSON.stringify(snapshot).includes('agentTransport')); assert(!JSON.stringify(plan).includes('agentTransport'));
  assert.equal((await fetchHistory(input, options)).items.length, 0);
  const events: ExecutionEvent[] = [];
  const hooks = { agentTransport: agent, executionId: `task-${agent.name}`, emit: async (event: ExecutionEvent) => { events.push(event); }, isCancellationRequested: async () => false };
  return { input: { privateSnapshot: snapshot }, plan, hooks, events };
}

test('two executors explicitly isolate inspection, planning, every nested pipeline and restart observation', async t => {
  const root = await fixture(t), agents = [new RecordingAgent('one'), new RecordingAgent('two')];
  const tasks = await Promise.all(agents.map(agent => planned(root, agent)));
  const outcomes = await Promise.all(tasks.map(task => executeTask(task.input, task.plan, task.hooks)));
  assert.deepEqual(outcomes.map(value => value.status), ['succeeded', 'succeeded'], JSON.stringify(outcomes));
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i]!, task = tasks[i]!;
    for (const operation of ['status', 'groupState', 'groupHistory', 'build', 'push', 'deployGroup', 'getJob', 'logPage', 'events'])
      assert(agent.calls.some(call => call.operation === operation), `${agent.name}: ${operation} bypassed explicit port`);
    const intents = task.events.filter(event => event.type === 'remote-intent');
    assert.equal(intents.length, 3);
    assert(intents.every(event => String(event.detail?.operationId).startsWith(`task-${agent.name}:`)));
    const refs = [...new Map(task.events.filter(event => event.remoteJob).map(event => [event.remoteJob!.jobId, event.remoteJob!])).values()] as RemoteJobRef[];
    assert(refs.every(ref => agent.jobs.has(ref.jobId)));
    const recovered = await reconcileTask(task.input, refs, task.hooks);
    assert.equal(recovered.status, 'succeeded'); assert(agent.calls.some(call => call.operation === 'listJobs'));
    const buildCount = agent.calls.filter(call => call.operation === 'build').length;
    let runtimeSnapshot: PrivateProjectSnapshot | undefined;
    const runtimePlan = await preparePlan(task.input, { kind: 'config-only', services: ['api'], configMode: 'inherit' },
      { agentTransport: agent, onPrivateSnapshot: async value => { runtimeSnapshot = value; } });
    assert(runtimeSnapshot);
    const runtimeOutcome = await executeTask({ privateSnapshot: runtimeSnapshot }, runtimePlan, task.hooks);
    assert.equal(runtimeOutcome.status, 'succeeded'); assert.equal(agent.calls.filter(call => call.operation === 'build').length, buildCount);
  }
});

test('accepted write with a lost response is attempted once and remains fenced for reconciliation', async t => {
  const root = await fixture(t), agent = new RecordingAgent('one'), task = await planned(root, agent);
  agent.loseDeployResponse = true;
  const result = await executeTask(task.input, task.plan, task.hooks);
  assert.equal(result.status, 'interrupted', JSON.stringify(result)); assert.deepEqual(result.output, { safeToReleaseGate: false });
  assert.equal(agent.calls.filter(call => call.operation === 'deployGroup').length, 1);
  assert.equal(agent.calls.filter(call => call.operation === 'cancelJob').length, 0);
  assert.equal(agent.jobs.size, 3); assert.match(result.error!, /reconcile the original operation/);
});

test('caller AbortSignal crosses nested requests without silently cancelling accepted remote jobs', async t => {
  const root = await fixture(t), agent = new RecordingAgent('one'), task = await planned(root, agent), controller = new AbortController();
  agent.abortOnDeployPoll = controller;
  const result = await executeTask(task.input, task.plan, { ...task.hooks, agentSignal: controller.signal });
  assert.equal(result.status, 'interrupted', JSON.stringify(result)); assert.deepEqual(result.output, { safeToReleaseGate: false });
  assert.equal(agent.calls.filter(call => call.operation === 'cancelJob').length, 0);
  assert(agent.calls.filter(call => call.operation === 'build' || call.operation === 'push' || call.operation === 'deployGroup' || call.operation === 'getJob')
    .every(call => call.options.signal === controller.signal));
});

test('explicit cancellation uses typed 409 as too-late once without claiming a remote cancellation', async () => {
  const agent = new RecordingAgent('one'), events: ExecutionEvent[] = [];
  const hooks = { agentTransport: agent, emit: async (event: ExecutionEvent) => { events.push(event); }, isCancellationRequested: async () => true };
  const observer = new JobObserver(new EventSink(hooks, []), hooks);
  const job = { id: '00000000-0000-4000-8000-000000000001', type: 'group-deploy' as const, status: 'running' as const, createdAt: '', updatedAt: '' };
  const observation = { handle: agent.target, jobId: job.id, label: 'deploy', job };
  await observer.observe(observation); await observer.observe(observation);
  assert.equal(agent.calls.filter(call => call.operation === 'cancelJob').length, 1);
  assert.equal(events.filter(event => event.type === 'cancel' && event.status === 'too-late').length, 1);
  assert(!events.some(event => event.type === 'cancel' && event.status === 'requested'));
});
