import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdtemp, writeFile, symlink, link, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DirectRef, registeredRef } from './agent-ref.js';
import { DirectAgentTransport } from './direct-agent-transport.js';
import { AgentTransportError } from './transport-error.js';
import { AGENT_SOURCE_BYTES, AGENT_JSON_BYTES } from './operation-policy.js';
import { directHttpFixture } from './direct-test.fixture.js';
import { captureOperationInput } from './operation-validation.js';

const options = () => ({ deadline: Date.now() + 3000 });
const rejected = (code: string, delivery: string) => (error: unknown) => error instanceof AgentTransportError && error.code === code && error.delivery === delivery && !error.remoteCancellation;
test('identity-only registered refs are unsupported without a request or direct fallback', async () => {
  let calls = 0;
  const transport = new DirectAgentTransport({ json: async <T>() => { calls++; return {} as T; }, upload: async () => { calls++; return { id: randomUUID() }; } });
  const ref = registeredRef({ agentId: randomUUID(), incarnation: randomUUID(), approvedRole: 'runtime', trustRevision: 1 });
  assert(!('url' in ref) && !('token' in ref));
  await assert.rejects(transport.call(ref, 'status', {}, options()), rejected('UNSUPPORTED_REF', 'unavailable'));
  await assert.rejects(transport.call(ref, 'gcExecute', {}, options()), rejected('UNSUPPORTED_REF', 'unavailable'));
  await assert.rejects(transport.uploadSource(ref, { path: '/does-not-exist', digest: `sha256:${'a'.repeat(64)}`, bytes: 2 }, options()), rejected('UNSUPPORTED_REF', 'unavailable'));
  assert.equal(calls, 0);
});
test('unknown opcodes, arbitrary HTTP fields and invalid cursors fail before HTTP', async () => {
  let calls = 0;
  const transport = new DirectAgentTransport({ json: async <T>() => { calls++; return {} as T; }, upload: async () => { calls++; return { id: randomUUID() }; } });
  const ref = new DirectRef({ url: 'http://127.0.0.1:1', token: randomBytes(32).toString('hex') }), jobId = randomUUID();
  for (const [op, input] of [['shell', {}], ['sourceUpload', {}], ['status', { method: 'POST', path: '/api/gc' }],
    ['getJob', { jobId: `${jobId}\n` }], ['logPage', { jobId, limit: 3 }], ['logPage', { jobId, limit: 131073 }], ['events', { jobId, after: -1 }],
    ['logTail', { jobId, tail: 2001 }], ['cancelJob', { jobId, reason: 'x'.repeat(501) }], ['status', { data: 'x'.repeat(AGENT_JSON_BYTES) }]]) {
    await assert.rejects(transport.call(ref, op as any, input as any, options()), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  }
  assert.equal(calls, 0);
  assert.throws(() => new DirectRef({ url: 'https://user:password@host.test', token: 'x' }), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  assert.throws(() => registeredRef({ agentId: randomUUID(), incarnation: randomUUID(), trustRevision: 0, approvedRole: 'runtime' }), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  assert.throws(() => registeredRef({ get agentId(): string { throw new Error('private malformed input'); },
    incarnation: randomUUID(), trustRevision: 1, approvedRole: 'runtime' }), error => rejected('INVALID_REQUEST', 'definitely-not-delivered')(error)
      && !(error as Error).message.includes('private'));
});
test('registered refs freeze one read of own fields and reject adversarial prototypes and unknown own keys', () => {
  const reads = { agentId: 0, incarnation: 0, trustRevision: 0, approvedRole: 0, bindingRevision: 0 };
  const agentId = randomUUID(), incarnation = randomUUID();
  const ref = registeredRef({
    get agentId() { return ++reads.agentId === 1 ? agentId : 'different'; },
    get incarnation() { return ++reads.incarnation === 1 ? incarnation : 'different'; },
    get trustRevision() { return ++reads.trustRevision === 1 ? 1 : -1; },
    get approvedRole(): 'runtime' { reads.approvedRole++; return 'runtime'; },
    get bindingRevision() { return ++reads.bindingRevision === 1 ? 2 : -1; },
  });
  assert.deepEqual(reads, { agentId: 1, incarnation: 1, trustRevision: 1, approvedRole: 1, bindingRevision: 1 });
  assert.deepEqual(ref, { kind: 'registered', agentId, incarnation, trustRevision: 1, approvedRole: 'runtime', bindingRevision: 2 });
  assert(Object.isFrozen(ref));
  let inheritedReads = 0;
  const inherited = Object.create({ get agentId() { inheritedReads++; return agentId; } });
  Object.assign(inherited, { incarnation, trustRevision: 1, approvedRole: 'runtime' });
  assert.throws(() => registeredRef(inherited), rejected('INVALID_REQUEST', 'definitely-not-delivered')); assert.equal(inheritedReads, 0);
  for (const extra of ['token', Symbol('token')]) {
    const input = { agentId, incarnation, trustRevision: 1, approvedRole: 'runtime' as const };
    Object.defineProperty(input, extra, { enumerable: false, get() { throw new Error('must not read unknown secret'); } });
    assert.throws(() => registeredRef(input), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  }
  assert.throws(() => registeredRef({ agentId: `${agentId}\n`, incarnation, trustRevision: 1, approvedRole: 'runtime' }), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
});
test('direct connection validation and frozen credentials use one captured value per field', () => {
  const reads = { url: 0, token: 0, caFile: 0 };
  const ref = new DirectRef({
    get url() { return ++reads.url === 1 ? 'https://example.test' : 'http://changed.test'; },
    get token() { return ++reads.token === 1 ? 'fixed' : 'changed'; },
    get caFile() { return ++reads.caFile === 1 ? '/fixture/ca.pem' : 'relative.pem'; },
  });
  assert.deepEqual(reads, { url: 1, token: 1, caFile: 1 });
  ref.withConnection(connection => assert.deepEqual(connection, { url: 'https://example.test', token: 'fixed', caFile: '/fixture/ca.pem' }));
});
test('only explicit legacy HTTP compatibility preserves unknown fields in the full JSON hash snapshot', () => {
  const input = { operationId: 'fixture:build', spec: { name: 'fixture' }, source: { type: 'tarball', id: randomUUID() },
    privatePayload: { nested: ['original'] }, payloadChanged: 1 };
  assert.throws(() => captureOperationInput('build', input as any), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  const snapshot = captureOperationInput('build', input as any, { compatibility: 'legacy-http' });
  assert.equal(JSON.stringify(snapshot), JSON.stringify(input));
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const originalHash = hash(snapshot);
  input.privatePayload.nested[0] = 'changed'; input.payloadChanged = 2;
  assert.equal(hash(snapshot), originalHash);
  assert.notEqual(hash(captureOperationInput('build', input as any, { compatibility: 'legacy-http' })), originalHash);
  for (const invalid of [
    { ...input, spec: { name: 'InvalidName' } },
    { ...input, source: { type: 'tarball', id: `${randomUUID()}\n` } },
    { ...input, source: { type: 'tarball', id: randomUUID(), arbitrary: 'extra' } },
    { ...input, operationId: 'invalid operation' },
    { ...input, extra: 'x'.repeat(AGENT_JSON_BYTES) },
  ]) assert.throws(() => captureOperationInput('build', invalid as any, { compatibility: 'legacy-http' }), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
  assert.throws(() => captureOperationInput('build', input as any, { compatibility: 'anything' } as any), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
});
test('maintenance failure tries once, strips upstream diagnostic secrets, and keeps timeout delivery unknown', async () => {
  const secret = randomBytes(32).toString('hex'); let requests = 0, status = 500;
  const fixture = await directHttpFixture((_req, res) => { requests++; res.writeHead(status); res.end(JSON.stringify({ error: { code: secret, message: secret }, password: secret })); });
  try {
    const transport = new DirectAgentTransport(), ref = new DirectRef({ url: fixture.url, token: secret });
    for (const value of [500, 408, 403]) {
      status = value;
      await assert.rejects(transport.call(ref, 'gcExecute', {}, options()), error => {
        assert(error instanceof AgentTransportError); assert(!JSON.stringify(error).includes(secret)); assert(!error.message.includes(secret));
        assert.equal(error.delivery, value === 403 ? 'rejected' : 'delivery-unknown'); assert(!('body' in error) && !('cause' in error)); return true;
      });
    }
    assert.equal(requests, 3);
  } finally { await fixture.close(); }
});
test('invalid success and mismatched Job identity fail closed without exposing payload', async () => {
  const secret = randomBytes(32).toString('hex'), fixture = await directHttpFixture((_req, res) => res.end(JSON.stringify({ jobId: secret, error: { message: secret } })));
  try {
    await assert.rejects(new DirectAgentTransport().call(new DirectRef({ url: fixture.url, token: secret }), 'gcExecute', {}, options()),
      error => rejected('INVALID_RESPONSE', 'delivery-unknown')(error) && !(error as Error).message.includes(secret));
  } finally { await fixture.close(); }
});
test('actual HTTP build/source/job responses reject UUIDs with a trailing newline', async () => {
  const id = randomUUID(), suffixId = `${id}\n`; let requests = 0;
  const fixture = await directHttpFixture(async (req, res) => {
    for await (const _chunk of req) { /* consume the bounded fixture body */ }
    requests++;
    res.end(JSON.stringify(req.url === '/api/build' ? { jobId: suffixId } : req.url === '/api/sources' ? { id: suffixId }
      : { jobs: [{ id: suffixId, type: 'build', status: 'succeeded', createdAt: 'fixture', updatedAt: 'fixture' }] }));
  });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-response-id-'));
  try {
    const transport = new DirectAgentTransport(), ref = new DirectRef({ url: fixture.url, token: 'fixture' });
    await assert.rejects(transport.call(ref, 'build', { source: { type: 'tarball', id }, spec: { name: 'fixture' } }, options()), rejected('INVALID_RESPONSE', 'delivery-unknown'));
    const bytes = gzipSync('fixture source'), file = path.join(directory, 'source.gz'); await writeFile(file, bytes, { mode: 0o600 });
    await assert.rejects(transport.uploadSource(ref, { path: file, bytes: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }, options()), rejected('INVALID_RESPONSE', 'delivery-unknown'));
    await assert.rejects(transport.call(ref, 'listJobs', {}, options()), rejected('INVALID_RESPONSE', 'delivery-unknown'));
    assert.equal(requests, 3);
  } finally { await fixture.close(); await rm(directory, { recursive: true, force: true }); }
});
test('source artifact size/digest/gzip/symlink/hardlink mismatches never upload', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-source-bounds-')); let requests = 0;
  const transport = new DirectAgentTransport({ json: async <T>() => ({} as T), upload: async () => { requests++; return { id: randomUUID() }; } });
  const ref = new DirectRef({ url: 'http://127.0.0.1:1', token: 'fixture' });
  try {
    const bytes = gzipSync('frozen source'), file = path.join(directory, 'source.gz'), digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}` as const;
    await writeFile(file, bytes, { mode: 0o600 }); await symlink(file, path.join(directory, 'sym'));
    for (const artifact of [{ path: file, bytes: AGENT_SOURCE_BYTES + 1, digest }, { path: file, bytes: bytes.length + 1, digest },
      { path: file, bytes: bytes.length, digest: `sha256:${'0'.repeat(64)}` as const }, { path: path.join(directory, 'sym'), bytes: bytes.length, digest }]) {
      await assert.rejects(transport.uploadSource(ref, artifact, options()), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
    }
    await link(file, path.join(directory, 'hard'));
    await assert.rejects(transport.uploadSource(ref, { path: file, bytes: bytes.length, digest }, options()), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
    const plain = Buffer.from('not gzip'), plainFile = path.join(directory, 'plain'); await writeFile(plainFile, plain);
    await assert.rejects(transport.uploadSource(ref, { path: plainFile, bytes: plain.length,
      digest: `sha256:${createHash('sha256').update(plain).digest('hex')}` }, options()), rejected('INVALID_REQUEST', 'definitely-not-delivered'));
    assert.equal(requests, 0); assert.equal(AGENT_SOURCE_BYTES, 300 * 1024 * 1024);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('explicit adapter dependency instances remain independent', async () => {
  const ids = [randomUUID(), randomUUID()]; let calls = 0;
  const one = new DirectAgentTransport({ json: async <T>() => { calls++; return { jobId: ids[0] } as T; }, upload: async () => ({ id: ids[0]! }) });
  const two = new DirectAgentTransport({ json: async <T>() => { calls++; return { jobId: ids[1] } as T; }, upload: async () => ({ id: ids[1]! }) });
  const ref = new DirectRef({ url: 'http://127.0.0.1:1', token: 'fixture' });
  assert.equal((await one.call(ref, 'gcExecute', {}, options())).jobId, ids[0]);
  assert.equal((await two.call(ref, 'gcExecute', {}, options())).jobId, ids[1]); assert.equal(calls, 2);
});
