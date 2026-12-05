import { existsSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") {
    return nextResolve(pathToFileURL(join(root, "node_modules/next/server.js")).href, context)
  }
  if (specifier.startsWith("@/")) {
    const abs = join(root, specifier.slice(2))
    const file = existsSync(`${abs}.ts`) ? `${abs}.ts` : existsSync(`${abs}.tsx`) ? `${abs}.tsx` : abs
    return nextResolve(pathToFileURL(file).href, context)
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.(?:js|mjs|cjs|ts|tsx|json)$/.test(specifier)) {
    return nextResolve(new URL(`${specifier}.ts`, context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
