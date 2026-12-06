// Screenshot-harness vite config: node_modules is a symlink into the main checkout,
// so fonts resolve outside the worktree; allow them.
import base from '../vite.config.ts';
export default { ...base, server: { ...base.server, fs: { strict: false } } };
