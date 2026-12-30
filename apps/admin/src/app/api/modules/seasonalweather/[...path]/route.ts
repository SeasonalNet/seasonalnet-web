import { NextRequest, NextResponse } from "next/server"
import { problemJson } from "@seasonalnet/shell/src/lib/server/problem"

import {
  SeasonalWeatherApiError,
  seasonalWeatherProblemSummary,
  seasonalWeatherApi,
  seasonalWeatherApiStream,
  seasonalWeatherPublicFetch,
  type SeasonalWeatherCapability,
} from "@/lib/server/modules/seasonalweather-api"

type RouteDef = {
  upstreamPath: string
  capability: SeasonalWeatherCapability
  methods: Array<"GET" | "POST" | "DELETE">
  forwardJsonBody?: boolean
  forwardFormData?: boolean
  forwardSearchParams?: boolean
  defaultBody?: unknown
  /** Stream the upstream response untouched (SSE). */
  stream?: boolean
  /** Public upstream endpoint: no token is sent. */
  public?: boolean
}

const ROUTES: Record<string, RouteDef> = {
  "cycle/rebuild": {
    upstreamPath: "/v1/cycle/rebuild",
    capability: "control",
    methods: ["POST"],
    defaultBody: {
      reason: "Admin UI rebuild cycle",
    },
  },
  "mode/heightened": {
    upstreamPath: "/v1/mode/heightened",
    capability: "control",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "mode/heightened/clear": {
    upstreamPath: "/v1/mode/heightened",
    capability: "control",
    methods: ["DELETE"],
    defaultBody: {
      reason: "Admin UI clear heightened mode",
    },
  },
  "tests/originate": {
    upstreamPath: "/v1/tests/originate",
    capability: "control",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "uploads/audio": {
    upstreamPath: "/v1/uploads/audio",
    capability: "control",
    methods: ["POST"],
    forwardFormData: true,
  },
  "originate/text": {
    upstreamPath: "/v1/originate/text",
    capability: "originate",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "originate/audio": {
    upstreamPath: "/v1/originate/audio",
    capability: "originate",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "inserts": {
    upstreamPath: "/v1/inserts",
    capability: "inserts",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "inserts/text": {
    upstreamPath: "/v1/inserts/text",
    capability: "inserts",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "inserts/audio": {
    upstreamPath: "/v1/inserts/audio",
    capability: "inserts",
    methods: ["POST"],
    forwardJsonBody: true,
  },
  "config/reload": {
    upstreamPath: "/v1/config/reload",
    capability: "config",
    methods: ["POST"],
    defaultBody: {
      reason: "Admin UI reload config",
    },
  },
  "cycle/plan": {
    upstreamPath: "/v1/cycle/plan",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "cycle/preview": {
    upstreamPath: "/v1/cycle/preview",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "segments": {
    upstreamPath: "/v1/segments",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "config/summary": {
    upstreamPath: "/v1/config/summary",
    capability: "config",
    methods: ["GET"],
  },
  "config/schema": {
    upstreamPath: "/v1/config/schema",
    capability: "config",
    methods: ["GET"],
  },
  "config/effective": {
    upstreamPath: "/v1/config/effective",
    capability: "config",
    methods: ["GET"],
  },
  "config/validate": {
    upstreamPath: "/v1/config/validate",
    capability: "config",
    methods: ["POST"],
    defaultBody: {},
  },
  "diagnostics/catalog": {
    upstreamPath: "/v1/diagnostics/catalog",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "diagnostics/active": {
    upstreamPath: "/v1/diagnostics/active",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "diagnostics/history": {
    upstreamPath: "/v1/diagnostics/history",
    capability: "read",
    methods: ["GET"],
    forwardSearchParams: true,
  },
  "events": {
    upstreamPath: "/v1/events",
    capability: "read",
    methods: ["GET"],
    stream: true,
  },
  healthz: { upstreamPath: "/healthz", capability: "read", methods: ["GET"], public: true },
  readyz: { upstreamPath: "/readyz", capability: "read", methods: ["GET"], public: true },
  metrics: { upstreamPath: "/metrics", capability: "read", methods: ["GET"], public: true },
  openapi: { upstreamPath: "/openapi.json", capability: "read", methods: ["GET"], public: true },
  docs: { upstreamPath: "/docs", capability: "read", methods: ["GET"], public: true },
}

async function handle(
  req: NextRequest,
  paramsPromise: Promise<{ path: string[] }>
) {
  const { path } = await paramsPromise
  const key = path.join("/")
  let def = ROUTES[key]

  if (!def && path[0] === "inserts" && path.length === 2) {
    const insertId = path[1]

    if (!/^[A-Za-z0-9_-]{1,96}$/.test(insertId)) {
      return problemJson({
        type: "/problems/bad-request",
        title: "Bad request",
        status: 400,
        detail: "Unsupported SeasonalWeather insert id.",
      })
    }

    def = {
      upstreamPath: `/v1/inserts/${encodeURIComponent(insertId)}`,
      capability: "inserts",
      methods: ["GET", "DELETE"],
    }
  }

  if (!def && path[0] === "segments" && (path.length === 2 || (path.length === 3 && path[2] === "refresh"))) {
    const segmentKey = path[1]
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(segmentKey)) {
      return problemJson({
        type: "/problems/bad-request",
        title: "Bad request",
        status: 400,
        detail: "Unsupported SeasonalWeather segment key.",
      })
    }
    def = path.length === 3
      ? {
          upstreamPath: `/v1/segments/${encodeURIComponent(segmentKey)}/refresh`,
          capability: "control",
          methods: ["POST"],
          defaultBody: {},
        }
      : {
          upstreamPath: `/v1/segments/${encodeURIComponent(segmentKey)}`,
          capability: "read",
          methods: ["GET"],
        }
  }

  if (!def && path[0] === "commands" && path.length === 2) {
    const commandId = path[1]
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(commandId)) {
      return problemJson({
        type: "/problems/bad-request",
        title: "Bad request",
        status: 400,
        detail: "Unsupported SeasonalWeather command id.",
      })
    }
    def = {
      upstreamPath: `/v1/commands/${encodeURIComponent(commandId)}`,
      capability: "read",
      methods: ["GET"],
    }
  }

  if (!def && path[0] === "diagnostics" && path[1] === "catalog" && path.length === 3) {
    const code = path[2]
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(code)) {
      return problemJson({
        type: "/problems/bad-request",
        title: "Bad request",
        status: 400,
        detail: "Unsupported SeasonalWeather diagnostic code.",
      })
    }
    def = {
      upstreamPath: `/v1/diagnostics/catalog/${encodeURIComponent(code)}`,
      capability: "read",
      methods: ["GET"],
    }
  }

  if (!def || !def.methods.includes(req.method as "GET" | "POST" | "DELETE")) {
    return problemJson({
      type: "/problems/not-found",
      title: "Not found",
      status: 404,
      detail: "No supported SeasonalWeather operation matches this route and method.",
    })
  }

  try {
    if (def.public) {
      const res = await seasonalWeatherPublicFetch(def.upstreamPath)
      return new NextResponse(res.body, {
        status: res.status,
        headers: { "content-type": res.headers.get("content-type") || "text/plain" },
      })
    }
    if (def.stream) {
      const res = await seasonalWeatherApiStream(def.upstreamPath, { method: req.method }, def.capability)
      return new NextResponse(res.body, {
        status: res.status,
        headers: { "content-type": res.headers.get("content-type") || "text/event-stream" },
      })
    }
    let body: BodyInit | undefined
    let headers: HeadersInit | undefined

    if (def.forwardFormData) {
      body = await req.formData()
    } else if (def.forwardJsonBody) {
      const raw = await req.text()
      body = raw
      headers = {
        "Content-Type": req.headers.get("content-type") || "application/json",
      }
    } else if (def.defaultBody !== undefined) {
      body = JSON.stringify(def.defaultBody)
      headers = { "Content-Type": "application/json" }
    }

    const upstreamPath = def.forwardSearchParams
      ? `${def.upstreamPath}${req.nextUrl.search}`
      : def.upstreamPath

    const result = await seasonalWeatherApi(
      upstreamPath,
      {
        method: req.method,
        headers,
        body,
      },
      def.capability
    )

    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof SeasonalWeatherApiError) {
      return problemJson({
        type: "/problems/upstream-seasonalweather-error",
        title: "SeasonalWeather API request failed",
        status: error.status,
        detail: seasonalWeatherProblemSummary(error.body, error.message),
        extensions: {
          upstream_status: error.status,
          ...(error.problem?.type ? { upstream_problem_type: error.problem.type } : {}),
          ...(error.problem?.code ? { upstream_code: error.problem.code } : {}),
          ...(error.problem?.request_id ? { upstream_request_id: error.problem.request_id } : {}),
        },
      })
    }

    return problemJson({
      type: "/problems/upstream-seasonalweather-error",
      title: "SeasonalWeather proxy failed",
      status: 500,
      detail: "The SeasonalWeather proxy could not complete the request.",
    })
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return handle(req, params)
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return handle(req, params)
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  return handle(req, params)
}
