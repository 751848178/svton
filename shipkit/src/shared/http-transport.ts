// Single node-core HTTP transport for every controller→agent call (M2-10):
// node's global fetch cannot take a custom CA, so entries paired with
// `--ca-file` would silently lose trust in doctor/init/release. All agent-API
// calls go through here, where an optional pinned CA file is honored.
// TLS verification is never disabled.

import { request as httpRequest } from 'node:http';
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https';
import { readFile, lstat, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { HttpLifecycle, TransportError } from './http-lifecycle.js';
export { TransportError } from './http-lifecycle.js';

export interface TransportOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** PEM CA bundle pinned by `ship pair --ca-file`; resolved relative to cwd */
  caFile?: string;
  timeoutMs?: number;
  /** Absolute whole-call deadline, including CA loading and response body. */
  deadline?: number;
  signal?: AbortSignal;
  maxResponseBytes?: number;
}

export interface TransportResult {
  status: number;
  body: Buffer;
}

async function loadCa(caFile: string, lifecycle: HttpLifecycle, bounded: boolean): Promise<Buffer> {
  if (!path.isAbsolute(caFile)) {
    throw new TransportError(
      `CA 引用是相对路径 '${caFile}'（历史记录，会随工作目录漂移）——用绝对路径重新执行 ship pair <url> --ca-file /绝对/路径/ca.pem，或编辑 ~/.ship/credentials.json 修正该条目；不要改用当前目录下同名证书`, 'invalid', 'not-delivered',
    );
  }
  try {
    if (bounded) {
      const named = await lstat(caFile); lifecycle.check();
      if (!named.isFile() || named.isSymbolicLink() || named.size < 1 || named.size > 1024 * 1024) throw lifecycle.error('invalid', 'CA trust file is invalid');
      const file = await open(caFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const before = await file.stat(); lifecycle.check();
        if (!before.isFile() || before.dev !== named.dev || before.ino !== named.ino || before.size !== named.size) throw lifecycle.error('invalid', 'CA trust file changed');
        const bytes = Buffer.alloc(before.size); let offset = 0;
        while (offset < bytes.length) {
          lifecycle.check(); const read = await file.read(bytes, offset, Math.min(65536, bytes.length - offset), offset);
          lifecycle.check();
          if (!read.bytesRead) throw lifecycle.error('invalid', 'CA trust file changed');
          offset += read.bytesRead;
        }
        lifecycle.check();
        const extra = await file.read(Buffer.alloc(1), 0, 1, offset), after = await file.stat(), current = await lstat(caFile);
        lifecycle.check();
        if (extra.bytesRead || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
          || current.isSymbolicLink() || current.dev !== before.dev || current.ino !== before.ino) throw lifecycle.error('invalid', 'CA trust file changed');
        return bytes;
      } finally { await file.close(); }
    }
    return await readFile(caFile, { signal: lifecycle.signal });
  } catch (e) {
    lifecycle.check();
    throw new TransportError(
      `无法读取 CA 文件 ${caFile}（${e instanceof Error ? e.message : String(e)}）——该入口以 ship pair --ca-file 配对，须保留同一 CA 文件才能建立信任`, 'invalid', 'not-delivered',
    );
  }
}

/** no agent/CA caching by design (M2-R3): the CA file is re-read per call so a
 *  deleted or replaced pinned reference fails immediately instead of continuing
 *  on stale trust material. */
async function agentFor(caFile: string, lifecycle: HttpLifecycle, bounded: boolean): Promise<HttpsAgent> {
  return new HttpsAgent({ ca: await lifecycle.wait(loadCa(caFile, lifecycle, bounded)) });
}

/** buffered request with a hard timeout; custom CA only narrows trust, never
 * widens it. async so a bad CA reference rejects instead of throwing synchronously. */
export async function requestBuffered(url: string, opts: TransportOptions = {}): Promise<TransportResult> {
  const lifecycle = new HttpLifecycle(opts.deadline, opts.signal);
  let agent: HttpsAgent | undefined;
  try {
  lifecycle.check();
  if (opts.maxResponseBytes !== undefined && (!Number.isSafeInteger(opts.maxResponseBytes) || opts.maxResponseBytes < 1)) {
    throw lifecycle.error('invalid', 'invalid response budget');
  }
  const u = new URL(url);
  const useCa = u.protocol === 'https:' && opts.caFile;
  agent = useCa ? await agentFor(opts.caFile!, lifecycle, opts.deadline !== undefined || opts.signal !== undefined || opts.maxResponseBytes !== undefined) : undefined;
  lifecycle.check();
  const payload = opts.body;
  const headers: Record<string, string> = {
    ...(payload !== undefined ? { 'content-length': String(typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength) } : {}),
    ...opts.headers,
  };
  const timeoutMs = opts.timeoutMs ?? 20_000;
  return await new Promise((resolve, reject) => {
    let settled = false;
    let response: import('node:http').IncomingMessage | undefined;
    const chunks: Buffer[] = [];
    let total = 0;
    const finish = (error?: Error, result?: TransportResult) => {
      if (settled) return;
      settled = true; lifecycle.signal.removeEventListener('abort', aborted);
      if (error) { chunks.length = 0; req.destroy(); response?.destroy(); reject(error); }
      else resolve(result!);
    };
    const aborted = () => { try { lifecycle.check(); } catch (error) { finish(error as Error); } };
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(
      u,
      { method: opts.method ?? 'GET', agent, headers, timeout: timeoutMs },
      (res) => {
        response = res;
        res.on('data', (c: Buffer) => {
          if (settled) return;
          try { lifecycle.check(); } catch (error) { finish(error as Error); return; }
          total += c.length;
          if (opts.maxResponseBytes !== undefined && total > opts.maxResponseBytes) { finish(lifecycle.error('limit', 'response budget exceeded')); return; }
          chunks.push(c);
        });
        res.on('end', () => {
          if (settled) return;
          try { lifecycle.check(); finish(undefined, { status: res.statusCode ?? 0, body: Buffer.concat(chunks) }); }
          catch (error) { finish(error as Error); }
        });
        res.on('error', (e: Error) => finish(lifecycle.error('network', e.message)));
        res.on('aborted', () => finish(lifecycle.error('network', 'response interrupted')));
      },
    );
    lifecycle.dispatched(); lifecycle.signal.addEventListener('abort', aborted, { once: true });
    req.on('timeout', () => finish(lifecycle.error('network', `request timed out after ${timeoutMs}ms`)));
    req.on('error', (e: Error) => finish(e instanceof TransportError ? e : lifecycle.error('network', e.message)));
    try { lifecycle.check(); } catch (error) { finish(error as Error); return; }
    if (payload !== undefined) req.write(payload);
    req.end();
  });
  } finally { lifecycle.dispose(); agent?.destroy(); }
}
