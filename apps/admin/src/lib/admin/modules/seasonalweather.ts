import {
  Activity,
  AlertTriangle,
  AudioLines,
  BookOpen,
  CalendarClock,
  Eye,
  FileSearch,
  List,
  Radio,
  RefreshCcw,
  Siren,
  Stethoscope,
  Upload,
  Waves,
  Wrench,
} from "lucide-react"

import type { AdminModule, AdminStatusItem, ModuleTone } from "../types"
import type { SeasonalWeatherOverview } from "../../server/modules/seasonalweather"

function reachabilityTone(value: boolean): ModuleTone {
  return value ? "success" : "danger"
}

function queueSummary(overview: SeasonalWeatherOverview) {
  const { nwws, cap, ern } = overview.queueSizes
  if (nwws === null || cap === null || ern === null) return "Unknown"
  return `NWWS ${nwws} · CAP ${cap} · ERN ${ern}`
}

function insertSummary(overview: SeasonalWeatherOverview) {
  const active = overview.inserts.active
  if (active === null) return "Unknown"
  const base = `${active} active`
  return overview.inserts.nextAirAt ? `${base} · next ${overview.inserts.nextAirAt}` : base
}

function shortHash(hash: string | null) {
  if (!hash) return "Unknown"
  return `${hash.slice(0, 12)}…`
}

function healthTone(overview: SeasonalWeatherOverview): ModuleTone {
  if (overview.healthOk === null) return "muted"
  return overview.healthOk ? "success" : "danger"
}

function healthLabel(overview: SeasonalWeatherOverview) {
  if (overview.healthState) return overview.healthState
  if (overview.healthOk === null) return "Unknown"
  return overview.healthOk ? "ready" : "not ready"
}

function seasonalWeatherStatus(overview: SeasonalWeatherOverview): AdminStatusItem[] {
  return [
    {
      label: "API",
      value: overview.reachable
        ? `Ready${overview.apiVersion ? ` · v${overview.apiVersion}` : ""}`
        : overview.configured
          ? "Offline"
          : "Not wired",
      tone: overview.configured ? reachabilityTone(overview.reachable) : "muted",
    },
    {
      label: "Mode",
      value: overview.mode ? overview.mode : overview.configured ? "Unknown" : "Pending",
      tone: overview.mode === "heightened" ? "warning" : "default",
    },
    {
      label: "Liquidsoap",
      value:
        overview.liquidsoapReachable === null
          ? "Unknown"
          : overview.liquidsoapReachable
            ? "Reachable"
            : "Unreachable",
      tone:
        overview.liquidsoapReachable === null
          ? "muted"
          : reachabilityTone(overview.liquidsoapReachable),
    },
    {
      label: "Queues",
      value: queueSummary(overview),
      tone: "muted",
    },
    {
      label: "Cycle inserts",
      value: insertSummary(overview),
      tone: overview.inserts.active && overview.inserts.active > 0 ? "warning" : "muted",
    },
    {
      label: "Health",
      value: healthLabel(overview),
      tone: healthTone(overview),
    },
    {
      label: "Last product",
      value: overview.lastProduct || "Waiting",
      tone: "muted",
    },
    {
      label: "Config",
      value: shortHash(overview.configHash),
      tone: "muted",
    },
  ]
}

export function buildSeasonalWeatherModule(
  overview: SeasonalWeatherOverview,
): AdminModule {
  const canControl = overview.configured
  const liveActionState = canControl ? "live" : "scaffolded"

  return {
    id: "seasonalweather",
    title: "SeasonalWeather",
    summary: overview.error
      ? overview.error
      : "Broadcast automation, monitoring, and runtime control.",
    tags: [
      "weather",
      "automation",
      overview.reachable ? "live" : overview.configured ? "backend" : "scaffolded",
    ],
    readiness: overview.reachable ? "live" : "scaffolded",
    groups: [
      {
        key: "status",
        title: "Status",
        summary: "State, feed, queues, and command visibility.",
        statusItems: seasonalWeatherStatus(overview),
      },
      {
        key: "operations",
        title: "Operations",
        summary: "Runtime control for station behavior.",
        actions: [
          {
            label: "Rebuild cycle",
            summary: "Refill the running cycle.",
            icon: RefreshCcw,
            state: liveActionState,
            href: "/api/modules/seasonalweather/cycle/rebuild",
            method: "POST",
            confirm: "Rebuild the SeasonalWeather cycle now?",
          },
          {
            label: "Schedule text insert",
            summary: "Add bounded spoken text into the normal cycle.",
            icon: AudioLines,
            state: liveActionState,
            href: "/api/modules/seasonalweather/inserts/text",
            method: "POST",
            dialogType: "cycle-insert-text",
          },
          {
            label: "Schedule audio insert",
            summary: "Add staged WAV audio into the normal cycle.",
            icon: Upload,
            state: liveActionState,
            href: "/api/modules/seasonalweather/inserts/audio",
            method: "POST",
            dialogType: "cycle-insert-audio",
          },
          {
            label: "Manage inserts",
            summary: "List and cancel active cycle inserts.",
            icon: Activity,
            state: liveActionState,
            href: "/api/modules/seasonalweather/inserts",
            method: "GET",
            dialogType: "cycle-inserts-manager",
          },
          {
            label: "Enable heightened mode",
            summary: "Shift the station into heightened behavior.",
            icon: AlertTriangle,
            tone: "warning",
            state: liveActionState,
            href: "/api/modules/seasonalweather/mode/heightened",
            method: "POST",
            dialogType: "heightened-mode",
          },
          {
            label: "Return to normal mode",
            summary: "Clear heightened mode and resume normal operation.",
            icon: Waves,
            state: liveActionState,
            href: "/api/modules/seasonalweather/mode/heightened/clear",
            method: "DELETE",
            confirm: "Return SeasonalWeather to normal mode?",
          },
          {
            label: "Cycle plan",
            summary: "Inspect the deterministic normal and focus cycle plan.",
            icon: CalendarClock,
            state: liveActionState,
            href: "/api/modules/seasonalweather/cycle/plan",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Cycle preview",
            summary: "Preview the current cycle selection without side effects.",
            icon: Eye,
            state: liveActionState,
            href: "/api/modules/seasonalweather/cycle/preview",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Segments",
            summary: "List authoritative static segments and runtime provenance.",
            icon: List,
            state: liveActionState,
            href: "/api/modules/seasonalweather/segments",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Diagnostics",
            summary: "Inspect active diagnostics and their history.",
            icon: Stethoscope,
            state: liveActionState,
            href: "/api/modules/seasonalweather/diagnostics/active",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Segment detail",
            summary: "Inspect one segment and its bounded provenance by key.",
            icon: Eye,
            state: liveActionState,
            href: "/api/modules/seasonalweather/segments/",
            method: "GET",
            dialogType: "inspect-input",
          },
          {
            label: "Refresh segment",
            summary: "Request an asynchronous refresh for one segment by key.",
            icon: RefreshCcw,
            state: liveActionState,
            href: "/api/modules/seasonalweather/segments/",
            method: "POST",
            dialogType: "inspect-input",
            pathSuffix: "/refresh",
          },
          {
            label: "Command detail",
            summary: "Inspect a command snapshot by command ID.",
            icon: FileSearch,
            state: liveActionState,
            href: "/api/modules/seasonalweather/commands/",
            method: "GET",
            dialogType: "inspect-input",
          },
          {
            label: "Diagnostics history",
            summary: "Inspect the diagnostics history.",
            icon: Stethoscope,
            state: liveActionState,
            href: "/api/modules/seasonalweather/diagnostics/history",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Diagnostic code",
            summary: "Inspect one diagnostic catalog entry by code.",
            icon: Stethoscope,
            state: liveActionState,
            href: "/api/modules/seasonalweather/diagnostics/catalog/",
            method: "GET",
            dialogType: "inspect-input",
          },
          {
            label: "Live events",
            summary: "Stream command and control-plane events (SSE).",
            icon: Radio,
            state: liveActionState,
            href: "/api/modules/seasonalweather/events",
            method: "GET",
            dialogType: "events-stream",
          },
        ],
      },
      {
        key: "administration",
        title: "Administration",
        summary: "Higher control and origination tools.",
        actions: [
          {
            label: "Originate test",
            summary: "Start a controlled test path.",
            icon: Siren,
            state: liveActionState,
            href: "/api/modules/seasonalweather/tests/originate",
            method: "POST",
            dialogType: "originate-test",
          },
          {
            label: "Upload audio",
            summary: "Stage a normalized WAV asset.",
            icon: Upload,
            state: liveActionState,
            href: "/api/modules/seasonalweather/uploads/audio",
            method: "POST",
            dialogType: "upload-audio",
          },
          {
            label: "Originate text",
            summary: "Push manual text origination.",
            icon: AudioLines,
            state: liveActionState,
            href: "/api/modules/seasonalweather/originate/text",
            method: "POST",
            dialogType: "originate-text",
          },
          {
            label: "Originate audio",
            summary: "Push staged audio to air.",
            icon: Activity,
            state: liveActionState,
            href: "/api/modules/seasonalweather/originate/audio",
            method: "POST",
            dialogType: "originate-audio",
          },
          {
            label: "Reload config",
            summary: "Hot-apply safe config changes.",
            icon: Wrench,
            tone: "warning",
            state: liveActionState,
            href: "/api/modules/seasonalweather/config/reload",
            method: "POST",
            confirm: "Reload SeasonalWeather config now?",
          },
          {
            label: "Config summary",
            summary: "Inspect the effective config summary.",
            icon: FileSearch,
            state: liveActionState,
            href: "/api/modules/seasonalweather/config/summary",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Config effective",
            summary: "Inspect the fully resolved effective config.",
            icon: BookOpen,
            state: liveActionState,
            href: "/api/modules/seasonalweather/config/effective",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Config schema",
            summary: "Inspect the published config schema.",
            icon: BookOpen,
            state: liveActionState,
            href: "/api/modules/seasonalweather/config/schema",
            method: "GET",
            dialogType: "inspect-json",
          },
          {
            label: "Validate config",
            summary: "Validate the configured candidate without changing runtime state.",
            icon: Wrench,
            state: liveActionState,
            href: "/api/modules/seasonalweather/config/validate",
            method: "POST",
            confirm: "Validate the SeasonalWeather config candidate now?",
          },
        ],
      },
    ],
  }
}
