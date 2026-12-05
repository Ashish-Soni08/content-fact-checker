import assert from "node:assert/strict"
import { test } from "node:test"
import config from "./next.config.mjs"

test("next build typechecks the project", () => {
  assert.notEqual(
    config.typescript?.ignoreBuildErrors,
    true,
    "Remove typescript.ignoreBuildErrors from next.config.mjs. It hid TS2322: keysConfigured (a string) was passed to EmptyState, which requires a boolean.",
  )
})
