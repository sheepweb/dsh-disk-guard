import { defineConfig } from 'tsdown'

/** Bundle the browser half as CommonJS; build-client.mjs wraps it for the page module loader. */
export default defineConfig({
  entry: ['lib/types/client/index.js'],
  outDir: 'lib',
  format: ['cjs'],
  platform: 'browser',
  target: 'es2022',
  fixedExtension: true,
  dts: false,
  clean: false,
  deps: {
    neverBundle: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives/client'],
  },
})
