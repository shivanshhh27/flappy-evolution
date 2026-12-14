import { defineConfig } from 'tsup';

// The shared @flappy/core workspace package ships TypeScript source, so it is bundled
// into the server build; every other dependency stays external (installed via npm).
export default defineConfig({
  entry: ['src/index.ts', 'src/migrate-cli.ts'],
  format: ['esm'],
  target: 'node20',
  outDir: 'dist',
  clean: true,
  splitting: false,
  noExternal: ['@flappy/core'],
  // PGlite loads its WASM/data files from its own package directory.
  external: ['@electric-sql/pglite'],
});
