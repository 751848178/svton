import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { lstat, open as nativeOpen, readFile } from 'node:fs/promises';
import { directTlsFixture } from './direct-test.fixture.js';
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
test('deadline during a delayed regular CA read rejects before HTTP; late filesystem completion closes its descriptor', async () => {
  let requests = 0, closes = 0, reads = 0;
  const fixture = await directTlsFixture((_req, res) => { requests++; res.end('{}'); });
  const patched = mock.module('node:fs/promises', { namedExports: {
    lstat, readFile,
    open: async (...args: Parameters<typeof nativeOpen>) => {
      const handle = await nativeOpen(...args);
      return { stat: handle.stat.bind(handle),
        read: async (...readArgs: any[]) => { reads++; await delay(250); return (handle.read as any)(...readArgs); },
        close: async () => { closes++; return handle.close(); } };
    },
  } });
  try {
    const { requestBuffered, TransportError } = await import('../shared/http-transport.js');
    const start = Date.now();
    await assert.rejects(requestBuffered(fixture.url, { caFile: fixture.caFile, deadline: start + 100, maxResponseBytes: 1024 }),
      error => error instanceof TransportError && error.reason === 'deadline' && error.delivery === 'not-delivered');
    assert(Date.now() - start < 200); assert.equal(requests, 0);
    await delay(500); assert.equal(closes, 1); assert.equal(reads, 1); assert.equal(requests, 0);
  } finally { patched.restore(); await fixture.close(); }
});
