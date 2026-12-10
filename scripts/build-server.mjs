// Bundle the API server (server/index.ts and its dependencies) into one plain-JS file, build/server.cjs,
// for hosts that run a JavaScript entrypoint rather than TypeScript through tsx (Amplify's Node.js adapter).
// `npm start` and Docker keep running server/index.ts with tsx.
import { build } from 'esbuild';

await build({
  entryPoints: ['server/index.ts'],
  outfile: 'build/server.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // ws loads these optional native speedups inside try/catch; without them it uses its JS fallback.
  external: ['bufferutil', 'utf-8-validate'],
  legalComments: 'none',
  logLevel: 'info',
});
