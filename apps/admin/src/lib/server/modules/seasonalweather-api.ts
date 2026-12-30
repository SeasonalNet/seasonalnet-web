import "server-only"

import { randomUUID } from "crypto"
import { fetchWithTimeout } from "@seasonalnet/shell/src/lib/fetch"

export type SeasonalWeatherCapability =
  | "read"
  | "control"
  | "originate"
  | "inserts"
  | "config"

const BASE_URL = process.env.SEASONALWEATHER_API_BASE?.trim().replace(/\/+$/, "")
const CLIENT_CREDENTIAL = process.env.SEASONALWEATHER_CLIENT_CREDENTIAL?.trim()
// Auth mode gate: "legacy" (static Bearer tokens, default) or "exchange"
// (client credential exchanged for short-lived access tokens).
const AUTH_MODE = (process.env.SEASONALWEATHER_AUTH_MODE?.trim().toLowerCase() || "legacy") as
  | "legacy"
  | "exchange"

// Mirrors the server's SCOPE_RE (seasonalweather/auth/policy.py).
const SCOPE_PATTERN = /^(?:\*|[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*)$/

const TOKENS: Record<SeasonalWeatherCapability, string | undefined> = {
  read: process.env.SEASONALWEATHER_READ_TOKEN,
  control: process.env.SEASONALWEATHER_CONTROL_TOKEN,
  originate: process.env.SEASONALWEATHER_ORIGINATE_TOKEN,
  inserts: process.env.SEASONALWEATHER_INSERTS_TOKEN || process.env.SEASONALWEATHER_CONTROL_TOKEN,
  config: process.env.SEASONALWEATHER_CONFIG_TOKEN || process.env.SEASONALWEATHER_CONTROL_TOKEN,
}

export type SeasonalWeatherProblemDetails = {
  type: string
  title: string
  status: number
  detail?: string
  instance?: string
  code?: string
  details?: Record<string, unknown>
  errors?: Array<Record<string, unknown>>
  request_id?: string
  [extension: string]: unknown
}

type LegacySeasonalWeatherErrorBody = {
  error?: string | { message?: string; code?: string; details?: unknown }
  request_id?: string
  [key: string]: unknown
}

type SeasonalWeatherErrorBody = SeasonalWeatherProblemDetails | LegacySeasonalWeatherErrorBody

export class SeasonalWeatherApiError extends Error {
  status: number
  body: SeasonalWeatherErrorBody | string | null
  problem: SeasonalWeatherProblemDetails | null

  constructor(message: string, status: number, body: SeasonalWeatherErrorBody | string | null = null) {
    super(message)
    this.name = "SeasonalWeatherApiError"
    this.status = status
    this.body = body
    this.problem = isProblemDetails(body) ? body : null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

function isProblemDetails(value: unknown): value is SeasonalWeatherProblemDetails {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    typeof value.title === "string" &&
    typeof value.status === "number"
  )
}

function legacyErrorMessage(error: LegacySeasonalWeatherErrorBody["error"]) {
  if (typeof error === "string") return error
  if (isRecord(error) && typeof error.message === "string") return error.message
  return null
}

export function seasonalWeatherProblemSummary(body: SeasonalWeatherErrorBody | string | null, fallback: string) {
  if (!body) return fallback
  if (typeof body === "string") return fallback

  if (isProblemDetails(body)) {
    const detail = typeof body.detail === "string" ? body.detail : null
    const title = typeof body.title === "string" ? body.title : null
    return detail || title || fallback
  }

  return legacyErrorMessage(body.error) || fallback
}

async function readResponseBody(res: Response): Promise<SeasonalWeatherErrorBody | string | null> {
  const text = await res.text().catch(() => "")
  if (!text) return null

  try {
    return JSON.parse(text) as SeasonalWeatherErrorBody
  } catch {
    return text
  }
}

type SeasonalWeatherTokenExchange = {
  accessToken: string
  tokenType: "Bearer"
  expiresIn: number
  scopes: string[]
}

type SeasonalWeatherTokenExchangeOptions = {
  scopes?: string[]
  ttlSeconds?: number
}

function validateTokenExchangeOptions(options: SeasonalWeatherTokenExchangeOptions) {
  const scopes = options.scopes === undefined ? undefined : [...new Set(options.scopes)]
  if (scopes !== undefined) {
    if (scopes.length === 0 || scopes.length > 32) {
      throw new SeasonalWeatherApiError("Token exchange scopes must contain between 1 and 32 entries.", 400)
    }
    if (!scopes.every((scope) => typeof scope === "string" && SCOPE_PATTERN.test(scope))) {
      throw new SeasonalWeatherApiError("Token exchange scopes are malformed.", 400)
    }
  }
  if (options.ttlSeconds !== undefined && (!Number.isInteger(options.ttlSeconds) || options.ttlSeconds <= 0)) {
    throw new SeasonalWeatherApiError("Token exchange ttlSeconds must be a positive integer.", 400)
  }
  return scopes
}

function parseTokenExchangeResponse(body: unknown): SeasonalWeatherTokenExchange {
  if (
    !isRecord(body) ||
    typeof body.access_token !== "string" ||
    !body.access_token ||
    typeof body.expires_in !== "number" ||
    !Array.isArray(body.scopes) ||
    !body.scopes.every((scope) => typeof scope === "string")
  ) {
    throw new SeasonalWeatherApiError("The SeasonalWeather API returned a malformed token exchange response.", 502)
  }
  return { accessToken: body.access_token, tokenType: "Bearer", expiresIn: body.expires_in, scopes: body.scopes }
}

/**
 * Exchange the server-side SeasonalWeather client credential for a
 * short-lived access token via POST /v1/auth/token. Server-only: the
 * credential is never sent to the browser.
 */
async function exchangeSeasonalWeatherToken(
  options: SeasonalWeatherTokenExchangeOptions = {}
): Promise<SeasonalWeatherTokenExchange> {
  // Callers (seasonalWeatherApi / seasonalWeatherApiStream) check BASE_URL
  // before resolving tokens, so only the credential needs checking here.
  if (!CLIENT_CREDENTIAL) {
    throw new SeasonalWeatherApiError(
      "Missing SeasonalWeather client credential: SEASONALWEATHER_CLIENT_CREDENTIAL",
      500
    )
  }
  const scopes = validateTokenExchangeOptions(options)

  let res: Response
  try {
    res = await fetchWithTimeout(`${BASE_URL}/v1/auth/token`, {
      method: "POST",
      headers: {
        Authorization: `SeasonalClient ${CLIENT_CREDENTIAL}`,
        Accept: "application/json, application/problem+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ scopes, ttl_seconds: options.ttlSeconds }),
      cache: "no-store",
    })
  } catch {
    throw new SeasonalWeatherApiError(
      "The SeasonalWeather API is temporarily unavailable.",
      502
    )
  }

  if (!res.ok) {
    const body = await readResponseBody(res)
    throw new SeasonalWeatherApiError(
      seasonalWeatherProblemSummary(body, `SeasonalWeather token exchange failed: ${res.status}`),
      res.status,
      body
    )
  }

  return parseTokenExchangeResponse(await res.json().catch(() => null))
}

const EXCHANGE_SCOPES: Record<SeasonalWeatherCapability, string[]> = {
  read: ["read:health", "read:status", "read:alerts", "read:diagnostics"],
  control: ["control:cycle", "control:mode", "control:tests", "control:audio"],
  originate: ["control:originate"],
  inserts: ["control:inserts"],
  config: ["read:config", "control:config"],
}

type CachedAccessToken = { token: string; expiresAt: number }
const exchangedTokens = new Map<string, CachedAccessToken>()

async function exchangedAccessToken(capability: SeasonalWeatherCapability): Promise<string> {
  const scopes = EXCHANGE_SCOPES[capability]
  const key = scopes.join(" ")
  const cached = exchangedTokens.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.token
  const exchange = await exchangeSeasonalWeatherToken({ scopes })
  const margin = Math.min(30_000, Math.max(0, (exchange.expiresIn * 1000) / 4))
  exchangedTokens.set(key, { token: exchange.accessToken, expiresAt: Date.now() + exchange.expiresIn * 1000 - margin })
  return exchange.accessToken
}

async function resolveAccessToken(capability: SeasonalWeatherCapability): Promise<string> {
  if (AUTH_MODE === "exchange") return exchangedAccessToken(capability)
  if (AUTH_MODE !== "legacy") {
    throw new SeasonalWeatherApiError(`Unsupported SEASONALWEATHER_AUTH_MODE: ${AUTH_MODE}`, 500)
  }
  const token = TOKENS[capability]
  if (!token) {
    throw new SeasonalWeatherApiError(`Missing SeasonalWeather token for capability: ${capability}`, 500)
  }
  return token
}

/**
 * Raw streaming passthrough (e.g. /v1/events SSE). Returns the upstream
 * Response untouched so the caller can stream it; errors are still mapped
 * to SeasonalWeatherApiError.
 */
export async function seasonalWeatherApiStream(
  upstreamPath: string,
  init: RequestInit = {},
  capability: SeasonalWeatherCapability = "read"
): Promise<Response> {
  if (!BASE_URL) {
    throw new SeasonalWeatherApiError("SEASONALWEATHER_API_BASE is not set for the admin app runtime.", 500)
  }
  const token = await resolveAccessToken(capability)
  const method = (init.method || "GET").toUpperCase()
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${token}`)
  headers.set("Accept", "application/json, application/problem+json")
  if (method !== "GET" && method !== "HEAD") {
    headers.set("Idempotency-Key", headers.get("Idempotency-Key") || randomUUID())
  }
  let res: Response
  try {
    res = await fetchWithTimeout(`${BASE_URL}${upstreamPath}`, { ...init, method, headers, cache: "no-store" })
  } catch {
    throw new SeasonalWeatherApiError("The SeasonalWeather API is temporarily unavailable.", 502)
  }
  if (!res.ok) {
    const body = await readResponseBody(res)
    throw new SeasonalWeatherApiError(
      seasonalWeatherProblemSummary(body, `SeasonalWeather API request failed: ${res.status}`),
      res.status,
      body
    )
  }
  return res
}

/** Public, unauthenticated upstream fetch (healthz, readyz, metrics, docs). */
export async function seasonalWeatherPublicFetch(upstreamPath: string): Promise<Response> {
  if (!BASE_URL) {
    throw new SeasonalWeatherApiError("SEASONALWEATHER_API_BASE is not set for the admin app runtime.", 500)
  }
  try {
    return await fetchWithTimeout(`${BASE_URL}${upstreamPath}`, { cache: "no-store" })
  } catch {
    throw new SeasonalWeatherApiError("The SeasonalWeather API is temporarily unavailable.", 502)
  }
}

export async function seasonalWeatherApi(
  upstreamPath: string,
  init: RequestInit = {},
  capability: SeasonalWeatherCapability = "read"
) {
  if (!BASE_URL) {
    throw new SeasonalWeatherApiError(
      "SEASONALWEATHER_API_BASE is not set for the admin app runtime.",
      500
    )
  }

  const token = await resolveAccessToken(capability)

  const method = (init.method || "GET").toUpperCase()
  const headers = new Headers(init.headers)

  headers.set("Authorization", `Bearer ${token}`)
  headers.set("Accept", "application/json, application/problem+json")

  const isMutating = method !== "GET" && method !== "HEAD"

  if (isMutating) {
    headers.set("Idempotency-Key", headers.get("Idempotency-Key") || randomUUID())
  }

  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  let res: Response
  try {
    res = await fetchWithTimeout(`${BASE_URL}${upstreamPath}`, {
      ...init,
      method,
      headers,
      cache: "no-store",
    })
  } catch {
    throw new SeasonalWeatherApiError(
      "The SeasonalWeather API is temporarily unavailable.",
      502
    )
  }

  const contentType = res.headers.get("content-type") || ""

  if (!res.ok) {
    const body = await readResponseBody(res)
    throw new SeasonalWeatherApiError(
      seasonalWeatherProblemSummary(body, `SeasonalWeather API request failed: ${res.status}`),
      res.status,
      body
    )
  }

  if (contentType.includes("application/json")) {
    return res.json()
  }

  return res.text()
}
