import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { NextRequest } from "next/server"
import { POST } from "../app/api/extract-url/route"

const originalFetch = globalThis.fetch
const article = `<article><p>${"Water boils at 100 degrees Celsius at sea level. ".repeat(4)}</p></article>`

afterEach(() => {
  globalThis.fetch = originalFetch
})

function request(url: unknown) {
  return new NextRequest("http://localhost/api/extract-url", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  })
}

test("does not fetch a link-local metadata address", async () => {
  let called = false
  globalThis.fetch = async () => {
    called = true
    return new Response(article)
  }
  const response = await POST(request("http://169.254.169.254/latest/meta-data/"))
  assert.equal(response.status, 400)
  assert.equal(called, false)
})

test("does not fetch file or loopback urls", async () => {
  const fetched: string[] = []
  globalThis.fetch = async (input) => {
    fetched.push(String(input))
    return new Response(article)
  }
  for (const url of ["file:///etc/passwd", "http://127.0.0.1/", "http://[::1]/", "http://10.0.0.5/"]) {
    const response = await POST(request(url))
    assert.equal(response.status, 400, url)
  }
  assert.deepEqual(fetched, [])
})

test("fetches a public url without following redirects", async () => {
  let redirect: RequestRedirect | undefined
  globalThis.fetch = async (_input, init) => {
    redirect = init?.redirect
    return new Response(article, { status: 200 })
  }
  const response = await POST(request("https://1.1.1.1/story"))
  assert.equal(response.status, 200)
  const body = (await response.json()) as { text: string }
  assert.match(body.text, /Water boils at 100 degrees Celsius/)
  assert.equal(redirect, "manual")
})

test("stops when a public url redirects to the metadata address", async () => {
  const fetched: string[] = []
  globalThis.fetch = async (input) => {
    fetched.push(String(input))
    return new Response(null, {
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data/" },
    })
  }
  const response = await POST(request("https://1.1.1.1/story"))
  assert.equal(response.status, 400)
  assert.equal(((await response.json()) as { error: string }).error, "That host is not allowed")
  assert.deepEqual(fetched, ["https://1.1.1.1/story"])
})
