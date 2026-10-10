import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { request as nativeRequest } from 'node:http';
test('whole deadline interrupts native HTTP while its lookup is still pending, without a DNS fallback', async () => {
  let lookups = 0;
  const patched = mock.module('node:http', { namedExports: {
    request: (url: URL, options: Parameters<typeof nativeRequest>[1], callback: Parameters<typeof nativeRequest>[2]) =>
      nativeRequest(url, { ...options, lookup: (() => { lookups++; }) as any }, callback),
  } });
  try {
    const { requestBuffered, TransportError } = await import('../shared/http-transport.js');
    const start = Date.now();
    await assert.rejects(requestBuffered('http://dns-pending.fixture', { deadline: start + 150, timeoutMs: 2000 }),
      error => error instanceof TransportError && error.reason === 'deadline' && error.delivery === 'unknown');
    assert(Date.now() - start < 1500); assert.equal(lookups, 1);
  } finally { patched.restore(); }
});
