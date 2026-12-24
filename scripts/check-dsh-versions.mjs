#!/usr/bin/env node
/**
 * Typecheck and test this package against official DSH release tags.
 *
 * Usage: pnpm run check:dsh-versions [-- --versions 0.3.0-rc.4,0.3.0-rc.5,0.4.0-alpha.1]
 *
 * Each tag is installed in its own temporary copy of the package, with every
 * `@deepseek-ai/dsh-*` devDependency pinned to that tag. The DSHU fork keeps
 * its own workspace packages, so it is verified inside the fork's monorepo
 * rather than here.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const DEFAULT_VERSIONS = ['0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-alpha.1']
const COPY = ['package.json', 'tsconfig.json', 'tsdown.config.ts', 'vitest.config.ts', 'pnpm-workspace.yaml', 'cordis.patch.yml', 'icon.svg', 'locale', 'src', 'tests']

const flag = process.argv.indexOf('--versions')
const versions = flag === -1 || process.argv[flag + 1] === undefined
  ? DEFAULT_VERSIONS
  : process.argv[flag + 1].split(',').map(value => value.trim()).filter(Boolean)

// Run the pnpm that launched this script when there is one, so the check works
// without a global pnpm on PATH (and with the same version on every platform).
const pnpmEntry = process.env.npm_execpath
const runPnpm = (args, cwd) => {
  const result = pnpmEntry === undefined || pnpmEntry === ''
    ? spawnSync('pnpm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
    : spawnSync(process.execPath, [pnpmEntry, ...args], { cwd, stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`pnpm ${args.join(' ')} exited with ${String(result.status)}`)
}

const checkVersion = async (version) => {
  const dir = await mkdtemp(join(tmpdir(), `dsh-disk-guard-${version}-`))
  try {
    for (const entry of COPY) await cp(join(root, entry), join(dir, entry), { recursive: true })
    const manifestPath = join(dir, 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    for (const name of Object.keys(manifest.devDependencies)) {
      if (name.startsWith('@deepseek-ai/dsh-')) manifest.devDependencies[name] = version
    }
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    runPnpm(['install', '--no-frozen-lockfile'], dir)
    runPnpm(['run', 'typecheck'], dir)
    runPnpm(['test'], dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

let failed = false
for (const version of versions) {
  console.log(`\n=== DSH ${version}`)
  try {
    await checkVersion(version)
    console.log(`=== DSH ${version}: ok`)
  } catch (error) {
    failed = true
    console.error(`=== DSH ${version}: FAILED — ${error instanceof Error ? error.message : String(error)}`)
  }
}
process.exitCode = failed ? 1 : 0
