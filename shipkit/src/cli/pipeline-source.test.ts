import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile, truncate, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { prepareFrozenArtifact } from './pipeline-source.js';
import type { FrozenSource } from './source-freeze.js';
import { AGENT_SOURCE_BYTES } from '../client/operation-policy.js';
import { createLogger } from '../shared/log.js';

const moduleMock = (mock as unknown as { module(url: URL, options: { namedExports: Record<string, unknown> }): unknown }).module.bind(mock);
let frozen: FrozenSource, providerCalls = 0, cleanups = 0;
moduleMock(new URL('./source-freeze.js', import.meta.url), { namedExports: {
  freezeSourceDir: async () => frozen, normalizeLiteralPath: (value: string) => value,
} });
moduleMock(new URL('../providers/registry.js', import.meta.url), { namedExports: {
  createBuilderProvider: async () => { providerCalls++; throw new Error('No provider may be reached'); },
  resolveShipkitRoot: () => { throw new Error('No runtime resolution may be reached'); },
} });
const { runMultiBuildPipeline } = await import('./pipeline-multi.js');
const { runBuildPipeline } = await import('./pipeline.js');

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(path.join(tmpdir(), 'shipkit-source-port-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tarball = path.join(root, 'source.tar.gz'), bytes = gzipSync(Buffer.from('independent fixture content'));
  await writeFile(tarball, bytes);
  await writeFile(path.join(root, 'ship.yaml'), 'name: app\n');
  frozen = { tarball, stagingDir: root, contentDigest: `sha256:${'c'.repeat(64)}`, files: 1, bytes: 27,
    cleanup: async () => { cleanups++; } };
  providerCalls = 0; cleanups = 0;
  return { root, bytes, config: { source: { repo: 'https://example.invalid/fixture.git', ref: 'a'.repeat(40) },
    builder: { mode: 'static' as const, static: { url: 'http://127.0.0.1:1', token: 'fixture-token' } },
    registry: { url: 'registry.invalid', namespace: 'test' }, runtime: { targets: {} } } };
}

test('compressed upload identity hashes the actual artifact rather than the source tree fingerprint', async t => {
  const fx = await fixture(t), artifact = await prepareFrozenArtifact(frozen);
  assert.equal(artifact.path, frozen.tarball); assert.equal(artifact.bytes, fx.bytes.length);
  assert.equal(artifact.digest, `sha256:${createHash('sha256').update(fx.bytes).digest('hex')}`);
  assert.notEqual(artifact.digest, frozen.contentDigest);
});

test('both build pipelines refuse oversized compressed source before any provider or network work', async t => {
  const fx = await fixture(t); await truncate(frozen.tarball, AGENT_SOURCE_BYTES + 1);
  const options = { config: fx.config, cwd: fx.root, fromDir: '.', logger: createLogger(false, () => {}), timeoutMs: 1000, managedCancellation: true };
  await assert.rejects(runMultiBuildPipeline({ ...options, spec: { schemaVersion: 2, name: 'app', services: { api: {} } }, selection: ['api'] }), /300MiB; no builder was provisioned/);
  await assert.rejects(runBuildPipeline(options), /300MiB; no builder was provisioned/);
  assert.equal(providerCalls, 0); assert.equal(cleanups, 2);
});

test('pre-aborted source preparation rejects and cleans its snapshot before provisioning', async t => {
  const fx = await fixture(t), controller = new AbortController(); controller.abort();
  await assert.rejects(runMultiBuildPipeline({ config: fx.config, cwd: fx.root, fromDir: '.', logger: createLogger(false, () => {}),
    timeoutMs: 1000, managedCancellation: true, agentSignal: controller.signal, spec: { schemaVersion: 2, name: 'app', services: { api: {} } }, selection: ['api'] }), /interrupted; no builder was provisioned/);
  assert.equal(providerCalls, 0); assert.equal(cleanups, 1);
});

test('linked source artifacts fail closed before reading their contents', async t => {
  await fixture(t); const original = frozen.tarball;
  await symlink(original, `${original}.symlink`); frozen = { ...frozen, tarball: `${original}.symlink` };
  await assert.rejects(prepareFrozenArtifact(frozen), /artifact is invalid/);
  await link(original, `${original}.hardlink`); frozen = { ...frozen, tarball: original };
  await assert.rejects(prepareFrozenArtifact(frozen), /artifact is invalid/);
  assert.equal(providerCalls, 0);
});
