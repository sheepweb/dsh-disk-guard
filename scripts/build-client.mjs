#!/usr/bin/env node
/**
 * Wrap the CommonJS client bundle into the lazy-CJS factory the DSH page's
 * module loader registers: window.__ModuleLoader__.load({ id, factory }).
 */
import { readFile, rm, writeFile } from 'node:fs/promises'

const PACKAGE_ID = '@deepseek-ai/dsh-disk-guard'
const BUNDLE = 'lib/index.cjs'
const OUTPUT = 'lib/client.js'

const body = await readFile(BUNDLE, 'utf8')
const wrapped = `window.__ModuleLoader__.load({id:\`${PACKAGE_ID}\`,factory:require=>{var module={exports:{}};var exports=module.exports;\n${body}\nreturn module.exports}});\n`
await writeFile(OUTPUT, wrapped)
await rm(BUNDLE, { force: true })
await rm(`${BUNDLE}.map`, { force: true })
console.log(`build-client: wrote ${OUTPUT}`)
