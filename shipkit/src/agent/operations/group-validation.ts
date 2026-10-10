import type { GroupDeployRequest, GroupRollbackRequest } from '../../shared/group-protocol.js';
import { HttpFail } from '../http-fail.js';
import { validateServiceConfig } from '../group-config.js';
import { validGroupReleaseId } from '../group-snapshots.js';

/** Domain constraints beyond the shared JSON DTO shape; common to every transport. */
export function validateGroupDeploy(req: GroupDeployRequest): void {
  for (const [name, c] of Object.entries(req.changed)) {
    if (/\s/.test(c.imageRef)) throw new HttpFail(400, 'bad_request', 'changed imageRef must not contain whitespace');
    if (c.envFileContent !== undefined && typeof c.envFileContent !== 'string') throw new HttpFail(400, 'bad_request', 'changed envFileContent must be a string');
    if (c.keepEnv !== undefined && typeof c.keepEnv !== 'boolean') throw new HttpFail(400, 'bad_request', 'changed keepEnv must be a boolean');
    try { validateServiceConfig(c as unknown as Record<string, unknown>, name); }
    catch { throw new HttpFail(400, 'bad_request', 'invalid service configuration reference'); }
    if (c.source !== undefined) {
      const src = c.source;
      if (!src || typeof src !== 'object' || !['git', 'tarball'].includes(src.type)) throw new HttpFail(400, 'bad_request', 'changed source.type must be git|tarball');
      if (src.contentDigest !== undefined && !/^sha256:[0-9a-f]{64}$/.test(src.contentDigest)) throw new HttpFail(400, 'bad_request', 'invalid source contentDigest');
      if (src.type === 'tarball' && src.sha !== undefined) throw new HttpFail(400, 'bad_request', 'tarball provenance must not contain a git commit');
    }
  }
  if (req.baseReleaseId !== undefined && req.baseReleaseId !== null && !validGroupReleaseId(req.baseReleaseId)) throw new HttpFail(400, 'bad_request', 'baseReleaseId must be a release id or null');
}
export function validateGroupRollback(req: GroupRollbackRequest): void {
  if (req.services?.some(name => !/^[a-z][a-z0-9-]{0,62}$/.test(name))) throw new HttpFail(400, 'bad_request', 'invalid service name');
  if (req.baseReleaseId !== undefined && !/^[a-z0-9-]{6,40}$/.test(req.baseReleaseId)) throw new HttpFail(400, 'bad_request', 'invalid baseReleaseId');
  if (req.targetReleaseId !== undefined && !validGroupReleaseId(req.targetReleaseId)) throw new HttpFail(400, 'bad_request', 'invalid targetReleaseId');
  if (req.targetReleaseId && !req.baseReleaseId) throw new HttpFail(400, 'bad_request', 'historical rollback requires baseReleaseId');
}
