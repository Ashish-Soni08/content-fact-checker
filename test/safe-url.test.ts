import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { fetchPublicUrl, parsePublicHttpUrl, resolvePublicHttpUrl, UnsafeUrlError } from "../lib/safe-url"

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

const article = `<article><p>${"Water boils at 100 degrees Celsius at sea level. ".repeat(4)}</p></article>`

test("accepts a public address", () => {
  assert.equal(parsePublicHttpUrl("https://1.1.1.1/story").href, "https://1.1.1.1/story")
  assert.equal(parsePublicHttpUrl("http://[2606:4700:4700::1111]/").href, "http://[2606:4700:4700::1111]/")
})

test("rejects targets that are not public http(s) urls", () => {
  const rejected = [
    "",
    "not a url",
    "file:///etc/passwd",
    "http://127.0.0.1/latest",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.1.2.3/",
    "http://192.168.0.5/",
    "http://172.16.0.1/",
    "http://[::1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[::ffff:7f00:1]/",
    "http://localhost/admin",
    "http://metadata.google.internal/",
    "http://printer/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://127.1/",
    "http://0177.0.0.1/",
    "http://user:pass@1.1.1.1/",
  ]
  for (const target of rejected) {
    assert.throws(() => parsePublicHttpUrl(target), UnsafeUrlError, target)
  }
})

test("rejects a hostname that resolves to a private address", async () => {
  await assert.rejects(
    () => resolvePublicHttpUrl("https://rebind.example/latest/meta-data/", async () => ["169.254.169.254"]),
    UnsafeUrlError,
  )
  await assert.rejects(
    () => resolvePublicHttpUrl("https://split.example/", async () => ["93.184.216.34", "127.0.0.1"]),
    UnsafeUrlError,
  )
})

test("accepts a hostname that resolves to a public address", async () => {
  const url = await resolvePublicHttpUrl("https://example.com/a", async () => ["93.184.216.34"])
  assert.equal(url.hostname, "example.com")
})

test("does not fetch a private address", async () => {
  let called = false
  globalThis.fetch = async () => {
    called = true
    return new Response(article)
  }
  await assert.rejects(() => fetchPublicUrl("http://169.254.169.254/latest/meta-data/"), UnsafeUrlError)
  assert.equal(called, false)
})

test("does not follow a redirect to a private address", async () => {
  const fetched: string[] = []
  globalThis.fetch = async (input) => {
    fetched.push(String(input))
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } })
  }
  await assert.rejects(
    () => fetchPublicUrl("https://1.1.1.1/story", { lookup: async () => ["1.1.1.1"] }),
    UnsafeUrlError,
  )
  assert.deepEqual(fetched, ["https://1.1.1.1/story"])
})

test("follows a redirect only when the next hop is public", async () => {
  const fetched: Array<{ url: string; redirect: RequestRedirect | undefined }> = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    fetched.push({ url, redirect: init?.redirect })
    if (url.includes("1.1.1.1")) {
      return new Response(null, { status: 301, headers: { location: "https://8.8.8.8/article" } })
    }
    return new Response(article, { status: 200 })
  }
  const response = await fetchPublicUrl("https://1.1.1.1/story")
  assert.equal(response.status, 200)
  assert.equal(await response.text(), article)
  assert.deepEqual(
    fetched.map((call) => call.redirect),
    ["manual", "manual"],
  )
})
