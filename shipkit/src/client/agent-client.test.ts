import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentClient } from './agent-client.js';
import { DirectRef, registeredRef, type AgentRef } from './agent-ref.js';
import type { AgentTransport, AgentCallOptions } from './agent-transport.js';
import type { AgentOperationInput, AgentOperationOutput, JsonAgentOperation, SourceArtifact } from './operation-contracts.js';
import { AgentTransportError } from './transport-error.js';

const registered = registeredRef({ agentId: '00000000-0000-4000-8000-000000000001',
  incarnation: '00000000-0000-4000-8000-000000000002', trustRevision: 1, approvedRole: 'both' });
class Port implements AgentTransport {
  readonly calls: Array<{ ref: AgentRef; options: AgentCallOptions }> = [];
  async call<K extends JsonAgentOperation>(ref: AgentRef, _operation: K, _input: AgentOperationInput[K], options: AgentCallOptions): Promise<AgentOperationOutput[K]> {
    this.calls.push({ ref, options });
    return { role: 'both', version: 'fixture', workRoot: '/fixture', docker: true } as AgentOperationOutput[K];
  }
  async uploadSource(ref: AgentRef, _artifact: SourceArtifact, options: AgentCallOptions) {
    this.calls.push({ ref, options }); return { id: '00000000-0000-4000-8000-000000000003' };
  }
}

test('captured per-instance ports preserve DirectRef and carry validated registered identities without URL credentials', async () => {
  const one = new Port(), two = new Port(), mutable = { agentTransport: one }, controller = new AbortController();
  const first = new AgentClient({ ...mutable, agentSignal: controller.signal }), second = new AgentClient({ agentTransport: two });
  mutable.agentTransport = two;
  const direct = new DirectRef({ url: 'http://127.0.0.1:1', token: 'fixture-token' });
  await first.call(direct, 'status', {});
  await first.call(registered, 'status', {});
  await second.uploadSource(registered, { path: '/does-not-exist/source.tar.gz', bytes: 2, digest: `sha256:${'a'.repeat(64)}` });
  assert.equal(one.calls.length, 2); assert.equal(two.calls.length, 1);
  assert.equal(one.calls[0]!.ref, direct); assert.deepEqual(one.calls[1]!.ref, registered);
  assert(Object.isFrozen(one.calls[1]!.ref)); assert.deepEqual(two.calls[0]!.ref, registered);
  assert.equal(one.calls[0]!.options.signal, controller.signal);
  assert(!JSON.stringify(one.calls[1]!.ref).includes('url')); assert(!JSON.stringify(one.calls[1]!.ref).includes('token'));
});

test('default registered call and upload refuse before HTTP or artifact filesystem access', async () => {
  const client = new AgentClient();
  const unavailable = (error: unknown) => error instanceof AgentTransportError && error.code === 'UNSUPPORTED_REF';
  await assert.rejects(client.call(registered, 'status', {}), unavailable);
  await assert.rejects(client.uploadSource(registered, { path: '/does-not-exist/source.tar.gz', bytes: 2, digest: `sha256:${'a'.repeat(64)}` }), unavailable);
});

test('registered fields are read once, and hostile identities never fall back to URL or token', async () => {
  const port = new Port(), client = new AgentClient({ agentTransport: port }); let reads = 0;
  const changing = { ...registered, get agentId() { return ++reads === 1 ? registered.agentId : 'unsafe'; } };
  await client.call(changing, 'status', {});
  assert.equal(reads, 1); assert.equal(port.calls[0]!.ref.kind, 'registered');
  const hostile = Object.create({ kind: 'registered', get url() { throw new Error('URL must never be read'); } });
  assert.throws(() => client.call(hostile, 'status', {}), (error: unknown) => error instanceof AgentTransportError && error.code === 'INVALID_REQUEST');
  const extra = { ...registered, get token() { throw new Error('Token must never be read'); } };
  assert.throws(() => client.call(extra, 'status', {}), (error: unknown) => error instanceof AgentTransportError && error.code === 'INVALID_REQUEST');
  assert.equal(port.calls.length, 1);
});
