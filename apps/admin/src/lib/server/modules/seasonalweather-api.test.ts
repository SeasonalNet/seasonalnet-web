import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const environmentKeys = [
  "SEASONALWEATHER_API_BASE",
  "SEASONALWEATHER_READ_TOKEN",
  "SEASONALWEATHER_CONTROL_TOKEN",
  "SEASONALWEATHER_ORIGINATE_TOKEN",
  "SEASONALWEATHER_INSERTS_TOKEN",
  "SEASONALWEATHER_CONFIG_TOKEN",
  "SEASONALWEATHER_CLIENT_CREDENTIAL",
  "SEASONALWEATHER_AUTH_MODE",
] as const
const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]))

async function loadApi(options: { base?: string; readToken?: string; controlToken?: string; clientCredential?: string; authMode?: string } = {}) {
  vi.resetModules()
  for (const key of environmentKeys) delete process.env[key]
  if (options.base !== undefined) process.env.SEASONALWEATHER_API_BASE = options.base
  if (options.readToken !== undefined) process.env.SEASONALWEATHER_READ_TOKEN = options.readToken
  if (options.controlToken !== undefined) process.env.SEASONALWEATHER_CONTROL_TOKEN = options.controlToken
  if (options.clientCredential !== undefined) process.env.SEASONALWEATHER_CLIENT_CREDENTIAL = options.clientCredential
  if (options.authMode !== undefined) process.env.SEASONALWEATHER_AUTH_MODE = options.authMode
  return import("./seasonalweather-api")
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const key of environmentKeys) {
    const value = originalEnvironment[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe("seasonalWeatherApi", () => {
  it("fails closed when base URL or capability credentials are missing", async () => {
    const missingBase = await loadApi({ readToken: "read" })
    await expect(missingBase.seasonalWeatherApi("/v1/status")).rejects.toMatchObject({ status: 500 })

    const missingToken = await loadApi({ base: "http://weather.internal" })
    await expect(missingToken.seasonalWeatherApi("/v1/status")).rejects.toThrow("Missing SeasonalWeather token")
  })

  it("authenticates reads and parses JSON success responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal///", readToken: "read-token" })

    await expect(seasonalWeatherApi("/v1/status")).resolves.toEqual({ ok: true })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://weather.internal/v1/status")
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer read-token")
    expect(new Headers(init.headers).has("idempotency-key")).toBe(false)
  })

  it("adds mutation safety headers and returns text responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("accepted", { status: 202 }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal", controlToken: "control-token" })

    await expect(seasonalWeatherApi("/v1/cycle/rebuild", { method: "POST", body: "{}" }, "control")).resolves.toBe("accepted")
    const headers = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers)
    expect(headers.get("authorization")).toBe("Bearer control-token")
    expect(headers.get("content-type")).toBe("application/json")
    expect(headers.get("idempotency-key")).toBeTruthy()
  })

  it("adds an idempotency key to audio uploads, which the API requires", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ asset_id: "asset_12345678" }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal", controlToken: "control-token" })

    await seasonalWeatherApi("/v1/uploads/audio", { method: "POST", body: new FormData() }, "control")
    const headers = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers)
    expect(headers.get("idempotency-key")).toBeTruthy()
  })

  it("preserves structured problems but does not use raw text as a public summary", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({
        type: "/problems/conflict",
        title: "Conflict",
        status: 409,
        detail: "A cycle rebuild is already active.",
      }, { status: 409 }))
      .mockResolvedValueOnce(new Response("private stack trace", { status: 500 }))
    vi.stubGlobal("fetch", fetchMock)
    const api = await loadApi({ base: "http://weather.internal", readToken: "read-token" })

    await expect(api.seasonalWeatherApi("/problem")).rejects.toMatchObject({
      status: 409,
      message: "A cycle rebuild is already active.",
      problem: { type: "/problems/conflict" },
    })
    let caught: unknown
    try {
      await api.seasonalWeatherApi("/text-error")
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ status: 500, message: "SeasonalWeather API request failed: 500" })
    expect(api.seasonalWeatherProblemSummary("private stack trace", "safe fallback")).toBe("safe fallback")
  })

  it("exchanges a client credential for a short-lived access token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({
        access_token: "test-token",
        token_type: "Bearer",
        expires_in: 300,
        scopes: ["read:health", "control:cycle"],
      }))
      .mockResolvedValue(Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApi } = await loadApi({
      base: "http://weather.internal",
      clientCredential: "swc_abc.secret",
      authMode: "exchange",
    })

    await expect(seasonalWeatherApi("/v1/status")).resolves.toEqual({ ok: true })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://weather.internal/v1/auth/token")
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(new Headers(init.headers).get("authorization")).toBe("SeasonalClient swc_abc.secret")
    expect(JSON.parse(String(init.body))).toEqual({
      scopes: ["read:health", "read:status", "read:alerts", "read:diagnostics"],
      ttl_seconds: undefined,
    })
    const apiInit = fetchMock.mock.calls[1]?.[1] as RequestInit
    expect(new Headers(apiInit.headers).get("authorization")).toBe("Bearer test-token")
  })

  it("fails closed when the client credential is missing in exchange mode", async () => {
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal", authMode: "exchange" })
    await expect(seasonalWeatherApi("/v1/status")).rejects.toMatchObject({ status: 500 })
  })

  it("propagates token-exchange problem details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      type: "/problems/forbidden",
      title: "Forbidden",
      status: 403,
      detail: "The requested scopes exceed the client policy.",
    }, { status: 403 })))
    const { seasonalWeatherApi } = await loadApi({
      base: "http://weather.internal",
      clientCredential: "swc_abc.secret",
      authMode: "exchange",
    })
    await expect(seasonalWeatherApi("/v1/status")).rejects.toMatchObject({
      status: 403,
      message: "The requested scopes exceed the client policy.",
    })
  })

  it("exchanges tokens and caches them in exchange mode", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(Response.json({ ok: true }))
      )
      .mockResolvedValueOnce(Response.json({ access_token: "swt_exchanged", token_type: "Bearer", expires_in: 300, scopes: [] }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApi } = await loadApi({
      base: "http://weather.internal",
      clientCredential: "swc_abc.secret",
      authMode: "exchange",
    })

    await expect(seasonalWeatherApi("/v1/status")).resolves.toEqual({ ok: true })
    await expect(seasonalWeatherApi("/v1/status")).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://weather.internal/v1/auth/token")
    const requestInit = fetchMock.mock.calls[1]?.[1] as RequestInit
    expect(new Headers(requestInit.headers).get("authorization")).toBe("Bearer swt_exchanged")
  })

  it("streams upstream responses without buffering", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("event: ping\ndata: {}", {
      headers: { "content-type": "text/event-stream" },
    }))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApiStream } = await loadApi({ base: "http://weather.internal", readToken: "read-token" })

    const res = await seasonalWeatherApiStream("/v1/events")
    expect(res.headers.get("content-type")).toContain("text/event-stream")
    await expect(res.text()).resolves.toContain("event: ping")
    expect(new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).get("authorization")).toBe("Bearer read-token")
  })

  it("fetches public upstream endpoints without a token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherPublicFetch } = await loadApi({ base: "http://weather.internal" })

    await expect(seasonalWeatherPublicFetch("/healthz")).resolves.toMatchObject({ status: 200 })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("http://weather.internal/healthz")
  })

  it("fails closed for an unknown auth mode", async () => {
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal", authMode: "bogus" })
    await expect(seasonalWeatherApi("/v1/status")).rejects.toMatchObject({ status: 500 })
  })

  it("summarizes legacy error bodies", async () => {
    const { seasonalWeatherProblemSummary } = await loadApi({ base: "http://weather.internal" })
    expect(seasonalWeatherProblemSummary({ error: "legacy failure" }, "fallback")).toBe("legacy failure")
    expect(seasonalWeatherProblemSummary({ error: { message: "legacy detail" } }, "fallback")).toBe("legacy detail")
    expect(seasonalWeatherProblemSummary({ error: { code: "LEGACY" } }, "fallback")).toBe("fallback")
    expect(seasonalWeatherProblemSummary({ type: "x", title: "Title only", status: 400 }, "fallback")).toBe("Title only")
    expect(seasonalWeatherProblemSummary(null, "fallback")).toBe("fallback")
  })

  it("rejects malformed token exchange responses and missing base URLs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "" })))
    const { seasonalWeatherApi: malformedApi } = await loadApi({
      base: "http://weather.internal",
      clientCredential: "swc_abc.secret",
      authMode: "exchange",
    })
    await expect(malformedApi("/v1/status")).rejects.toMatchObject({ status: 502 })

    const { seasonalWeatherApi: missingBaseApi } = await loadApi({ clientCredential: "swc_abc.secret", authMode: "exchange" })
    await expect(missingBaseApi("/v1/status")).rejects.toMatchObject({ status: 500 })
  })

  it("sanitizes token-exchange transport failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("refused")))
    const { seasonalWeatherApi } = await loadApi({
      base: "http://weather.internal",
      clientCredential: "swc_abc.secret",
      authMode: "exchange",
    })
    await expect(seasonalWeatherApi("/v1/status")).rejects.toMatchObject({ status: 502 })
  })

  it("handles stream error paths and mutation idempotency", async () => {
    const missingBase = await loadApi({ readToken: "read-token" })
    await expect(missingBase.seasonalWeatherApiStream("/v1/events")).rejects.toMatchObject({ status: 500 })

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(new Response("ok"))
    vi.stubGlobal("fetch", fetchMock)
    const { seasonalWeatherApiStream } = await loadApi({ base: "http://weather.internal", controlToken: "control-token" })
    await expect(seasonalWeatherApiStream("/v1/events", { method: "POST" }, "control")).rejects.toMatchObject({ status: 500 })
    await seasonalWeatherApiStream("/v1/segment", { method: "POST" }, "control")
    expect(new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).get("idempotency-key")).toBeTruthy()
  })

  it("sanitizes stream and public transport failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("refused")))
    const { seasonalWeatherApiStream, seasonalWeatherPublicFetch } = await loadApi({
      base: "http://weather.internal",
      readToken: "read-token",
    })
    await expect(seasonalWeatherApiStream("/v1/events")).rejects.toMatchObject({ status: 502 })
    await expect(seasonalWeatherPublicFetch("/healthz")).rejects.toMatchObject({ status: 502 })

    const missingBase = await loadApi({})
    await expect(missingBase.seasonalWeatherPublicFetch("/healthz")).rejects.toMatchObject({ status: 500 })
  })

  it("sanitizes transport failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private host refused")))
    const { seasonalWeatherApi } = await loadApi({ base: "http://weather.internal", readToken: "read-token" })

    await expect(seasonalWeatherApi("/v1/status")).rejects.toMatchObject({
      status: 502,
      message: "The SeasonalWeather API is temporarily unavailable.",
    })
  })
})
