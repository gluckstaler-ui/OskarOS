#!/usr/bin/env node
// Puts the engines into a page, so the vibe stays ONE file and nobody types 90 KB of engine by hand. The page carries
//   <style data-engine="scroll-craft"></style>  <style data-engine="scroll-layers"></style>     (in <head>, before its own CSS)
//   <script data-engine="scroll-craft"></script> <script data-engine="scroll-layers"></script>  (at the end of <body>)
// and this fills them; run again after a page edit or an engine update, it refreshes them.
//   node skills/scroll-layers/inline.mjs public/<session>/vibe-3-name.html
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SRC = {
  'scroll-craft': { style: join(here, '../scroll-craft/engine/scrollcraft.css'), script: join(here, '../scroll-craft/engine/scrollcraft.js') },
  'scroll-layers': { style: join(here, 'layers.css'), script: join(here, 'layers.js') },
}
const file = process.argv[2]
if (!file) { console.error('usage: node skills/scroll-layers/inline.mjs <page.html>'); process.exit(2) }
let html = readFileSync(file, 'utf8'), done = []
html = html.replace(/<(style|script)([^>]*\sdata-engine="([^"]+)"[^>]*)>[\s\S]*?<\/\1>/g, (all, tag, attrs, name) => {
  const src = SRC[name]?.[tag]
  if (!src) throw new Error(`no engine "${name}" (${Object.keys(SRC).join(', ')})`)
  done.push(`${name} ${tag}`)
  return `<${tag}${attrs}>\n${readFileSync(src, 'utf8').replace(/<\/(script|style)/gi, '<\\/$1')}</${tag}>`
})
if (!done.length) { console.error('no <style data-engine> / <script data-engine> in ' + file); process.exit(1) }
// scroll-craft is started by the page; layers.js starts itself
if (done.includes('scroll-craft script') && !/ScrollCraft\.(mount|auto)/.test(html.replace(/<script[^>]*data-engine[\s\S]*?<\/script>/g, ''))) console.error('note: the page never calls ScrollCraft.mount(document)')
writeFileSync(file, html)
console.log(`${file}: ${done.join(', ')}`)
