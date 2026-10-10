import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { startAgentHttp } from '../agent/server-http.js';
import { SecurityStore } from '../agent/security.js';
import { JobStore } from '../agent/jobs.js';
import { api } from '../shared/http.js';
import { DirectRef } from './agent-ref.js';
import { DirectAgentTransport } from './direct-agent-transport.js';
import { AgentTransportError } from './transport-error.js';

test('actual Agent HTTP reports paired caller role, retains onboarding and denies cross-role controls', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-direct-role-')), master = randomBytes(32).toString('hex');
  const jobs = new JobStore(directory); await jobs.loadPersisted();
  const built = await jobs.create('build', async () => ({ fixture: true })); await jobs.drain();
  const agent = await startAgentHttp({ role: 'both', token: master, host: '127.0.0.1', port: 0, workRoot: directory,
    dockerOk: async () => false, log: { info() {}, warn() {}, error() {} }, drainOnClose: true });
  try {
    const security = new SecurityStore(path.join(directory, 'security.json')); await security.load();
    const exchange = async (role: 'builder' | 'runtime') => {
      const code = await security.createCode(role, 15);
      return api<{ token: string; role: string }>(agent.url, undefined, 'POST', '/api/pairing/exchange', { code: code.code });
    };
    const builder = await exchange('builder'), runtime = await exchange('runtime'), transport = new DirectAgentTransport();
    const b = new DirectRef({ url: agent.url, token: builder.token }), r = new DirectRef({ url: agent.url, token: runtime.token });
    const options = () => ({ deadline: Date.now() + 3000 });
    const status = await transport.call(b, 'status', {}, options()); assert.equal(status.role, 'both'); assert.equal(status.auth?.role, 'builder');
    assert.equal((await transport.call(r, 'status', {}, options())).auth?.role, 'runtime');
    assert.equal((await transport.call(b, 'getJob', { jobId: built.id }, options())).id, built.id);
    assert((await transport.call(b, 'listJobs', {}, options())).some(job => job.id === built.id));
    await assert.rejects(transport.call(b, 'gcExecute', {}, options()), error => error instanceof AgentTransportError && error.status === 403);
    await assert.rejects(transport.call(r, 'push', { name: 'web', tag: '0.0.1' }, options()), error => error instanceof AgentTransportError && error.status === 403);
    await assert.rejects(transport.call(new DirectRef({ url: agent.url, token: 'wrong fixture token' }), 'status', {}, options()),
      error => error instanceof AgentTransportError && error.status === 401 && !('body' in error));
    assert.equal((await transport.call(r, 'gcPreview', {}, options())).mode, 'preview');
  } finally { await agent.close(); await rm(directory, { recursive: true, force: true }); }
});
