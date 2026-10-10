import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { AgentDelivery } from '../client/transport-error.js';
import { FailingBuilder } from './pipeline-delivery.fixture.js';
import type { BuilderProvider } from '../providers/provider.js';
import type { ShipConfig } from '../shared/types.js';
import { createLogger } from '../shared/log.js';
import type { ExecutionEvent } from '../platform/contracts.js';
import type { PrivateProjectSnapshot } from '../platform/private-snapshot.js';
import { cloudCredentialDigests } from '../platform/cloud-credential-trust.js';

const moduleMock = (mock as unknown as { module(url: URL, options: { namedExports: Record<string, unknown> }): unknown }).module.bind(mock);
let provider: BuilderProvider, releases = 0;
moduleMock(new URL('../providers/registry.js', import.meta.url), { namedExports: {
  createBuilderProvider: async () => provider, resolveShipkitRoot: () => { throw new Error('Unused path'); },
} });
moduleMock(new URL('../providers/tencent-client.js', import.meta.url), { namedExports: { sweepExpiredBuilders: async () => {} } });
const { runMultiBuildPipeline } = await import('./pipeline-multi.js');
const { runBuildPipeline } = await import('./pipeline.js');
const { executeTask } = await import('../platform/execute-task.js');
const { preparePlan } = await import('../platform/prepare-plan.js');

async function fixture(t: { after(fn: () => Promise<void>): void }, phase: 'build' | 'push', delivery: AgentDelivery) {
  const root = await mkdtemp(path.join(tmpdir(), 'shipkit-delivery-lease-')), agent = new FailingBuilder(phase, delivery);
  process.env.SHIPKIT_STATE_DIR = path.join(root, 'state');
  // Fresh test subprocess only: no real cloud credentials are read or used by this fixture.
  process.env.TENCENTCLOUD_SECRET_ID = 'isolated-qa-id'; process.env.TENCENTCLOUD_SECRET_KEY = 'isolated-qa-key';
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'ship.yaml'), 'name: app-one\n');
  await writeFile(path.join(root, 'one.yaml'), 'fixture: config\n');
  releases = 0;
  provider = { kind: 'isolated-dynamic', ensure: async () => agent.target,
    status: async () => ({ kind: 'isolated-dynamic', active: true, detail: { instanceId: 'owned-qa-builder' } }),
    release: async () => { releases++; } };
  const config: ShipConfig = { ...agent.snapshot(root).config, builder: { mode: 'dynamic', dynamic: { provider: 'tencent' } } };
  const stages: Array<{ stage: string; status: string; detail?: Record<string, unknown> }> = [];
  const logger = createLogger(false, () => {});
  logger.stage = async (stage, status, detail) => { stages.push({ stage, status, detail }); };
  logger.operationId = async (stage, service) => `fixture:${stage}:${service ?? 'group'}`;
  return { root, agent, config, stages, logger };
}

for (const pipeline of ['single', 'group'] as const) for (const phase of ['build', 'push'] as const)
  for (const delivery of ['delivery-unknown', 'definitely-not-delivered', 'rejected'] as const) {
    test(`${pipeline} ${phase}: ${delivery} retains only uncertain dynamic builder work`, async t => {
      const fx = await fixture(t, phase, delivery);
      const options = { config: fx.config, cwd: fx.root, logger: fx.logger, timeoutMs: 1000, agentTransport: fx.agent };
      await assert.rejects(pipeline === 'single' ? runBuildPipeline(options)
        : runMultiBuildPipeline({ ...options, managedCancellation: true, spec: { schemaVersion: 2, name: 'app-one', services: { api: {} } }, selection: ['api'] }));
      assert.equal(fx.agent.attempts, 1);
      assert.equal(releases, delivery === 'delivery-unknown' ? 0 : 1);
      const cleanup = fx.stages.find(event => event.stage === 'cleanup');
      if (delivery === 'delivery-unknown') {
        assert.equal(cleanup?.status, 'failed'); assert.equal(cleanup?.detail?.reason, 'delivery-unknown');
        assert.equal(cleanup?.detail?.leaseRef, 'owned-qa-builder');
        assert.equal(fx.agent.jobs.size, phase === 'build' ? 1 : 2);
      } else assert.equal(cleanup?.status, 'running');
      assert(!fx.agent.calls.some(call => call.operation === 'cancelJob'));
    });
  }

for (const phase of ['build', 'push'] as const) test(`platform ${phase}: unmapped accepted intent retains lease and task gate`, async t => {
  const fx = await fixture(t, phase, 'delivery-unknown');
  const input = { privateSnapshot: { ...fx.agent.snapshot(fx.root), config: fx.config, cloudCredentialDigests: cloudCredentialDigests(fx.config) } };
  let snapshot: PrivateProjectSnapshot | undefined;
  const plan = await preparePlan(input, { kind: 'release', services: ['api'], sourceMode: 'git' },
    { agentTransport: fx.agent, onPrivateSnapshot: async value => { snapshot = value; } });
  assert(snapshot);
  const events: ExecutionEvent[] = [];
  const outcome = await executeTask({ privateSnapshot: snapshot }, plan, { agentTransport: fx.agent, executionId: 'owned-platform-task',
    emit: async event => { events.push(event); }, isCancellationRequested: async () => false });
  assert.equal(outcome.status, 'interrupted', JSON.stringify(outcome)); assert.deepEqual(outcome.output, { safeToReleaseGate: false });
  assert.equal(releases, 0); assert.equal(fx.agent.attempts, 1); assert.equal(outcome.cleanupState, 'pending');
  assert(events.some(event => event.type === 'remote-intent' && event.stageKey === phase));
  assert(!events.some(event => event.remoteJob?.stageKey === phase));
  assert.equal(events.find(event => event.type === 'cleanup' && event.status === 'pending')?.detail?.leaseRef, 'owned-qa-builder');
});
