import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UnsafeUrlError"
  }
}

export type LookupFn = (hostname: string) => Promise<string[]>

const blocked = new BlockList()

for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(address, prefix)
}

blocked.addAddress("::", "ipv6")
blocked.addAddress("::1", "ipv6")
blocked.addSubnet("fc00::", 7, "ipv6")
blocked.addSubnet("fe80::", 10, "ipv6")
blocked.addSubnet("ff00::", 8, "ipv6")

const MAX_REDIRECTS = 5

function isObfuscatedIp(hostname: string): boolean {
  const labels = hostname.split(".")
  return labels.length > 0 && labels.every((label) => /^(?:0x[0-9a-f]+|\d+)$/i.test(label))
}

function isBlockedAddress(ip: string): boolean {
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip)
  if (dotted) return isBlockedAddress(dotted[1])
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip)
  if (hex) {
    const high = Number.parseInt(hex[1], 16)
    const low = Number.parseInt(hex[2], 16)
    return isBlockedAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }
  if (isIP(ip) === 4) return blocked.check(ip)
  if (isIP(ip) === 6) return blocked.check(ip, "ipv6")
  return true
}

function assertPublicHostname(hostname: string): void {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase()
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  ) {
    throw new UnsafeUrlError("That host is not allowed")
  }
  if (isIP(host) !== 0) {
    if (isBlockedAddress(host)) throw new UnsafeUrlError("That host is not allowed")
    return
  }
  if (isObfuscatedIp(host) || !host.includes(".")) {
    throw new UnsafeUrlError("That host is not allowed")
  }
}

export function parsePublicHttpUrl(raw: unknown): URL {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new UnsafeUrlError("Missing URL")
  }
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new UnsafeUrlError("Invalid URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http and https URLs can be extracted")
  }
  if (url.username !== "" || url.password !== "") {
    throw new UnsafeUrlError("URLs with credentials are not allowed")
  }
  assertPublicHostname(url.hostname)
  return url
}

async function lookupAll(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true })
  return records.map((record) => record.address)
}

export async function resolvePublicHttpUrl(raw: unknown, lookupHost: LookupFn = lookupAll): Promise<URL> {
  const url = parsePublicHttpUrl(raw)
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "")
  if (isIP(host) !== 0) return url
  let addresses: string[]
  try {
    addresses = await lookupHost(host)
  } catch {
    throw new UnsafeUrlError("Could not resolve host")
  }
  if (addresses.length === 0 || addresses.some((address) => isBlockedAddress(address))) {
    throw new UnsafeUrlError("That host is not allowed")
  }
  return url
}

export async function fetchPublicUrl(
  raw: unknown,
  options: { headers?: HeadersInit; lookup?: LookupFn } = {},
): Promise<Response> {
  const lookupHost = options.lookup ?? lookupAll
  let current = await resolvePublicHttpUrl(raw, lookupHost)
  for (let hop = 0; ; hop++) {
    const response = await fetch(current, {
      redirect: "manual",
      headers: options.headers,
    })
    if (response.status < 300 || response.status >= 400) return response
    const location = response.headers.get("location")
    await response.body?.cancel()
    if (!location || hop >= MAX_REDIRECTS - 1) {
      throw new UnsafeUrlError("That redirect is not allowed")
    }
    current = await resolvePublicHttpUrl(new URL(location, current).href, lookupHost)
  }
}
