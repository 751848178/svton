import { defineSvtonProject } from '@svton/cli';

// Public Svton packages/templates and the separate AI Agent product remain here.
// Devpilot and Shipkit now live in the sibling devpilot repository.
export default defineSvtonProject({
  schema: 1,
  apps: {
    'agent-web': { dir: 'apps/agent-web', type: 'next', port: 3210 },
    'agent-desktop': { dir: 'apps/agent-desktop', type: 'node' },
  },
});
