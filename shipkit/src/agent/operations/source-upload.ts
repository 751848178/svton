import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { AGENT_SOURCE_BYTES } from '../../shared/agent-operations/operation-policy.js';
import { exec } from '../../shared/exec.js';
import { streamBodyToFile } from '../body.js';
import { newTarballId } from '../source.js';
import { HttpFail } from '../http-fail.js';
import { requireDocker } from '../route-guards.js';
import type { AgentOperationDependencies } from './contracts.js';

/** Keep the existing upload retention policy independent of request transport. */
async function gcSources(sourcesRoot: string): Promise<void> {
  const entries = (await readdir(sourcesRoot, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory() && e.name.startsWith('tar-'));
  const aged = await Promise.all(entries.map(async e => {
    const p = path.join(sourcesRoot, e.name);
    return { p, m: (await stat(p).catch(() => null))?.mtimeMs ?? 0 };
  }));
  aged.sort((a, b) => b.m - a.m);
  for (const { p, m } of aged.slice(20)) {
    if (Date.now() - m > 24 * 3600_000) await rm(p, { recursive: true, force: true });
  }
}
/** Internal stream port only. The Agent chooses every filesystem path. */
export async function uploadSource(d: AgentOperationDependencies, source: Readable): Promise<{ id: string }> {
  await requireDocker(d.dockerOk)();
  const id = newTarballId();
  const root = path.join(d.workRoot, 'sources');
  const dir = path.join(root, `tar-${id}`), incoming = path.join(root, `${id}.incoming`);
  await mkdir(root, { recursive: true });
  try {
    const bytes = await streamBodyToFile(source, AGENT_SOURCE_BYTES, incoming);
    if (!bytes) throw new HttpFail(400, 'bad_request', 'tar.gz body required (got an empty body)');
    await mkdir(dir, { recursive: true });
    const result = await exec('tar', ['-xzf', incoming, '-C', dir], { timeoutMs: 5 * 60_000 });
    if (result.code !== 0) throw new HttpFail(400, 'bad_tarball', 'tar extract failed');
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    await rm(incoming, { force: true });
    throw error;
  }
  await rm(incoming, { force: true });
  await gcSources(root);
  return { id };
}
