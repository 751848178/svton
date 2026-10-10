import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { lstat, open as nativeOpen, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test('source verification deadline is not delayed by a late regular-file read and releases the owned descriptor', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shipkit-source-deadline-')), file = path.join(directory, 'source.gz');
  const bytes = gzipSync('owned source'); await writeFile(file, bytes); let closes = 0, reads = 0;
  const patched = mock.module('node:fs/promises', { namedExports: { lstat,
    open: async (...args: Parameters<typeof nativeOpen>) => {
      const handle = await nativeOpen(...args);
      return { stat: handle.stat.bind(handle), read: async (...readArgs: any[]) => { reads++; await delay(250); return (handle.read as any)(...readArgs); },
        close: async () => { closes++; return handle.close(); } };
    },
  } });
  try {
    const { readSourceArtifact } = await import('./source-artifact.js');
    const { AgentTransportError } = await import('./transport-error.js');
    const start = Date.now();
    await assert.rejects(readSourceArtifact({ path: file, bytes: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` },
      { deadline: start + 100 }), error => error instanceof AgentTransportError && error.code === 'REQUEST_DEADLINE' && error.delivery === 'definitely-not-delivered');
    assert(Date.now() - start < 200); await delay(500); assert.equal(reads, 1); assert.equal(closes, 1);
  } finally { patched.restore(); await rm(directory, { recursive: true, force: true }); }
});
