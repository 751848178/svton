import assert from 'node:assert/strict';
import test from 'node:test';
import { requestBuffered, TransportError } from '../shared/http-transport.js';
import { DirectRef } from './agent-ref.js';
import { DirectAgentTransport } from './direct-agent-transport.js';
import { AgentTransportError } from './transport-error.js';
import { directHttpFixture, directTlsFixture } from './direct-test.fixture.js';
import { rm, writeFile, symlink, chmod } from 'node:fs/promises';
import path from 'node:path';
import { createServer as createNetServer } from 'node:net';
import { spawnSync } from 'node:child_process';
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test('whole deadline closes continuously streaming response rather than resetting on every chunk', async () => {
  let closed = false;
  const fixture = await directHttpFixture((_req, res) => {
    res.writeHead(200); const interval = setInterval(() => res.write('x'), 10);
    res.on('close', () => { clearInterval(interval); closed = true; });
  });
  try {
    const start = Date.now();
    await assert.rejects(requestBuffered(fixture.url, { deadline: start + 200, timeoutMs: 2000, maxResponseBytes: 10000 }),
      error => error instanceof TransportError && error.reason === 'deadline' && error.delivery === 'unknown');
    assert(Date.now() - start < 1500); await delay(30); assert(closed);
  } finally { await fixture.close(); }
});
test('abort closes request/response and never sends cancellation or retries accepted maintenance', async () => {
  let count = 0, cancelled = false, closed = false;
  const fixture = await directHttpFixture((req, res) => { count++; cancelled ||= req.url?.endsWith('/cancel') ?? false;
    res.on('close', () => { closed = true; }); });
  try {
    const controller = new AbortController(), transport = new DirectAgentTransport(), ref = new DirectRef({ url: fixture.url, token: 'fixture' });
    const pending = transport.call(ref, 'gcExecute', {}, { deadline: Date.now() + 2000, signal: controller.signal });
    await delay(50); controller.abort(new Error('caller private reason'));
    await assert.rejects(pending, error => error instanceof AgentTransportError && error.code === 'REQUEST_ABORTED'
      && error.delivery === 'delivery-unknown' && !error.message.includes('private') && !error.remoteCancellation);
    await delay(30); assert(closed); assert.equal(count, 1); assert(!cancelled);
  } finally { await fixture.close(); }
});
test('pre-abort and elapsed deadlines do not make a request, and response byte overflow closes the stream', async () => {
  let count = 0, closed = false;
  const fixture = await directHttpFixture((_req, res) => { count++; res.writeHead(200); res.write('x'.repeat(1025)); res.on('close', () => { closed = true; }); });
  try {
    const controller = new AbortController(); controller.abort();
    for (const options of [{ signal: controller.signal }, { deadline: Date.now() - 1 }]) {
      await assert.rejects(requestBuffered(fixture.url, options), error => error instanceof TransportError && error.delivery === 'not-delivered');
    }
    assert.equal(count, 0);
    await assert.rejects(requestBuffered(fixture.url, { deadline: Date.now() + 1000, maxResponseBytes: 1024 }),
      error => error instanceof TransportError && error.reason === 'limit');
    await delay(30); assert(closed); assert.equal(count, 1);
  } finally { await fixture.close(); }
});
test('deadline also bounds native TLS handshake before response headers', async () => {
  let closed = false; const sockets = new Set<import('node:net').Socket>();
  const server = createNetServer(socket => { sockets.add(socket); socket.on('close', () => { closed = true; sockets.delete(socket); }); socket.on('data', () => {}); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(requestBuffered(`https://127.0.0.1:${(server.address() as { port: number }).port}`, { deadline: Date.now() + 150 }),
      error => error instanceof TransportError && error.reason === 'deadline');
    await delay(30); assert(closed);
  } finally { for (const socket of sockets) socket.destroy(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
test('strict TLS uses the pinned CA per call, refuses wrong/missing/replaced/symlink CA and never disables verification', async () => {
  let count = 0; const status = { role: 'both', version: 'fixture', workRoot: '/fixture', docker: false };
  const fixture = await directTlsFixture((_req, res) => { count++; res.end(JSON.stringify(status)); });
  const wrong = await directTlsFixture((_req, res) => res.end('{}'));
  const transport = new DirectAgentTransport(), options = () => ({ deadline: Date.now() + 3000 });
  try {
    await assert.rejects(transport.call(new DirectRef({ url: fixture.url, token: 'fixture' }), 'status', {}, options()));
    await assert.rejects(transport.call(new DirectRef({ url: fixture.url, token: 'fixture', caFile: wrong.caFile }), 'status', {}, options()));
    const ref = new DirectRef({ url: fixture.url, token: 'fixture', caFile: fixture.caFile });
    await chmod(fixture.caFile, 0o644);
    assert.equal((await transport.call(ref, 'status', {}, options())).role, 'both'); assert.equal(count, 1);
    const sym = path.join(fixture.directory, 'symbolic-ca'); await symlink(fixture.caFile, sym);
    await assert.rejects(transport.call(new DirectRef({ url: fixture.url, token: 'fixture', caFile: sym }), 'status', {}, options()),
      error => error instanceof AgentTransportError && error.delivery === 'definitely-not-delivered');
    const huge = path.join(fixture.directory, 'oversized-ca'); await writeFile(huge, Buffer.alloc(1024 * 1024 + 1));
    const fifo = path.join(fixture.directory, 'fifo-ca'); assert.equal(spawnSync('mkfifo', [fifo], { timeout: 3000 }).status, 0);
    for (const caFile of [huge, fifo]) await assert.rejects(transport.call(new DirectRef({ url: fixture.url, token: 'fixture', caFile }), 'status', {}, options()),
      error => error instanceof AgentTransportError && error.delivery === 'definitely-not-delivered');
    await writeFile(fixture.caFile, 'not a certificate'); await assert.rejects(transport.call(ref, 'status', {}, options()));
    await rm(fixture.caFile); await assert.rejects(transport.call(ref, 'status', {}, options()),
      error => error instanceof AgentTransportError && error.delivery === 'definitely-not-delivered');
    assert.equal(count, 1);
  } finally { await wrong.close(); await fixture.close(); }
});
test('legacy calls without new lifetime options retain JSON response/default timeout compatibility', async () => {
  const fixture = await directHttpFixture((_req, res) => { setTimeout(() => res.end('legacy body'), 30); });
  try { assert.equal((await requestBuffered(fixture.url, { timeoutMs: 1000 })).body.toString(), 'legacy body'); }
  finally { await fixture.close(); }
});
