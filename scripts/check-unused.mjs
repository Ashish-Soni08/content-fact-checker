import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

const root = process.cwd()

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, acc)
    else acc.push(path)
  }
  return acc
}

const files = walk(root)
const imported = new Set()
const importRe = /(?:import|@import)\s*(?:url\()?['"]([^'"]+\.css)['"]/g

for (const file of files) {
  if (!/\.(?:tsx|ts|css|mjs|js)$/.test(file)) continue
  const text = readFileSync(file, "utf8")
  for (const match of text.matchAll(importRe)) {
    imported.add(resolve(dirname(file), match[1]))
  }
}

const sourceFiles = files.filter((file) => {
  if (!/\.tsx?$/.test(file) || file.endsWith(".d.ts")) return false
  if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) return false
  if (file.startsWith(join(root, "test") + "/")) return false
  return true
})
const entryRe = /\/(page|layout|route|loading|error|not-found|template|default|global-error|middleware)\.(tsx|ts)$/
const entries = sourceFiles.filter((file) => entryRe.test(file) && file.includes(`${join(root, "app")}`))
const importReTs = /from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g

function resolveImport(from, specifier) {
  const base = specifier.startsWith("@/")
    ? join(root, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null
  if (!base) return null
  for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    if (existsSync(base + suffix)) return base + suffix
  }
  return existsSync(base) && statSync(base).isFile() ? base : null
}

const reachable = new Set()
const queue = [...entries]
while (queue.length > 0) {
  const file = queue.pop()
  if (!file || reachable.has(file)) continue
  reachable.add(file)
  const text = readFileSync(file, "utf8")
  for (const match of text.matchAll(importReTs)) {
    const target = resolveImport(file, match[1] || match[2])
    if (target) queue.push(target)
  }
}

let failed = false
for (const file of sourceFiles) {
  if (reachable.has(file)) continue
  console.error(
    `${relative(root, file)} is not imported by the app. Delete it, or import it from a page, layout, or route.`,
  )
  failed = true
}

for (const css of files.filter((file) => file.endsWith(".css"))) {
  if (!imported.has(resolve(css))) {
    console.error(
      `${relative(root, css)} is not imported. Delete it. app/layout.tsx imports app/globals.css, which is the stylesheet this app loads.`,
    )
    failed = true
  }
}

const tsc = spawnSync(join(root, "node_modules/.bin/tsc"), ["--noEmit", "--pretty", "false"], {
  cwd: root,
  encoding: "utf8",
})
const out = `${tsc.stdout ?? ""}${tsc.stderr ?? ""}`
if (out.includes("TS6133")) {
  console.error(
    "TS6133: a declaration is never read. Delete it. A leading underscore does not count as a use. A next/font loader only loads the font when its className or variable is passed to JSX.",
  )
}
if (out) process.stdout.write(out.endsWith("\n") ? out : `${out}\n`)
if ((tsc.status ?? 1) !== 0) failed = true
if (failed) process.exit(1)
