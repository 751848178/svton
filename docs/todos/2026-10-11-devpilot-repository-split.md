# Devpilot split completion — 2026-10-11

Stable source baseline 0efb2a1a and all committed history are preserved in the new repository's private verified .migration-backup. Frozen shipkit/0.0.1 is unchanged. All 89 original WIP/evidence files were hash-verified before retirement.

- Platform: ../devpilot/apps/backend and apps/web; internal toolkit: packages/shipkit.
- Complete legacy source/reference archive: ../devpilot/archive/devpilot-legacy, 5,044 source file hashes preserved and excluded from default builds.
- Incomplete registration B2: new repository codex/registration-b2-wip; not merged into the stable split branch.
- Public Svton packages, CLI/templates, skills, AI Agent product and relevant docs remain here.
- Removed migrated products from Git tracking, default workspace/init scripts and root lock importers after independent acceptance.
- Kept local Shipkit/API/Web physical working copies and ignored data/keys/Agent state because processes still use those paths. No production restart/data migration/ingress change was performed.

Full new-repository verification and restoration instructions are in ../devpilot/docs/migration. Physical local service copies require a separately verified switchover before deletion.

## Final retirement verification

- Retired 6,194 tracked source/reference files; kept 1,155 core/API/Web working-copy files physically for active local processes.
- All 5,044 archived source hashes and all 89 original WIP/evidence hashes pass. Original shipkit/0.0.1 annotated tag still resolves to 0d46cb909aadc24955342a3dafe9c880390a1ca8.
- Remaining 33 lock importers and local link targets are valid; migrated apps/core are excluded from the default workspace.
- Svton docs build passes. Two pre-existing Markdown rendering issues were corrected without runtime code changes.
- Original local backend/Web processes remain alive and local HTTP returns 200; same 9 production container IDs/names, server-internal platform HTTP returns 200.
- Public skipkit.svton.cn reachability was not confirmed: local TLS probe failed and remote DNS lookup failed. No DNS/ingress change was attempted.
- Labeled isolated acceptance container and its two synthetic data/key volumes were removed; existing services/data were not altered.
