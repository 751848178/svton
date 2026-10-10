import type { ProjectSpec } from '../shared/spec-v2.js';
import type { BuilderReleaseOutcome } from './builder-lease.js';

/** per-service provenance: git keeps repo/ref/sha; from-dir keeps a content
 *  digest of the exact uploaded tree — no fabricated git identity (R10) */
export interface GroupBuildProvenance {
  type: 'git' | 'tarball';
  id?: string;
  repo?: string;
  ref?: string;
  sha?: string;
  contentDigest?: string;
}

export interface GroupBuildService {
  imageRef: string;
  tag: string;
  digest?: string;
  sha?: string;
  /** the EFFECTIVE platform this slice built for (service override wins) */
  platform: string;
  /** the arch the builder actually reported, when known */
  arch?: string;
  /** true only when arch was confirmed === platform (never asserted blindly) */
  archVerified: boolean;
  source: GroupBuildProvenance;
}

/** the deployable build manifest: per-service digest-pinned refs and their OWN
 *  provenance (source type/sha) — inherited services are added by the runtime */
export interface GroupBuildManifest {
  project: string;
  spec: ProjectSpec;
  services: Record<string, GroupBuildService>;
  builderUrl: string;
  builderRelease: BuilderReleaseOutcome;
}
