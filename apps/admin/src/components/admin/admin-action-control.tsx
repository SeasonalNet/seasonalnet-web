"use client"

import * as React from "react"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { AdminActionButton } from "@/components/admin/admin-action-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Textarea } from "@/components/ui/textarea"
import type { AdminActionDialogType } from "@/lib/admin/types"
import { fetchWithTimeout } from "@seasonalnet/shell/src/lib/fetch"

const LAST_UPLOADED_AUDIO_ASSET_KEY = "seasonalweather:lastUploadedAudioAssetId"
const AUDIO_UPLOAD_TIMEOUT_MS = 60_000

function readStoredValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function storeValue(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

const selectClassName =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm " +
  "ring-offset-background focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-ring focus-visible:ring-offset-2"

type AdminActionControlProps = {
  href?: string
  method?: "GET" | "POST" | "DELETE"
  confirm?: string
  dialogType?: AdminActionDialogType
  pathSuffix?: string
  label: string
  summary: string
}

type VoiceMode = "voice_only" | "full_eas"
type InterruptPolicy = "interrupt_then_refill" | "queue_after_current_alert"

type OriginationFormState = {
  eventCode: "ADR" | "DMO" | "RWT" | "RMT" | "SPS"
  headline: string
  voiceMode: VoiceMode
  sameCodesText: string
  sender: string
  expiresInMinutes: number
  interruptPolicy: InterruptPolicy
  heightened: boolean | null
  text: string
  audioAssetId: string
}

function defaultOriginationForm(): OriginationFormState {
  return {
    eventCode: "SPS",
    headline: "",
    voiceMode: "voice_only",
    sameCodesText: "",
    sender: "",
    expiresInMinutes: 30,
    interruptPolicy: "interrupt_then_refill",
    heightened: null,
    text: "",
    audioAssetId: "",
  }
}

function parseSameCodes(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean)
    )
  )
}

async function getErrorMessage(res: Response) {
  try {
    const data = await res.json()
    if (typeof data?.detail === "string") return data.detail
    if (typeof data?.error === "string") return data.error
    if (typeof data?.error?.message === "string") return data.error.message
    if (typeof data?.title === "string") return data.title
    return JSON.stringify(data?.error ?? data)
  } catch {
    return `Request failed: ${res.status}`
  }
}

const TriggerButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof Button> & { label?: string }
>(function TriggerButton({ className, children, label = "Run", ...props }, ref) {
  return (
    <Button
      ref={ref}
      type="button"
      variant="outline"
      size="sm"
      className={`shrink-0 rounded-full ${className ?? ""}`}
      {...props}
    >
      {children ?? label}
    </Button>
  )
})

async function postJsonAction(args: {
  href: string
  method?: "POST" | "DELETE"
  payload: unknown
  loadingMessage: string
  successMessage: string
}) {
  const toastId = toast.loading(args.loadingMessage)

  try {
    const res = await fetchWithTimeout(args.href, {
      method: args.method || "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args.payload),
      cache: "no-store",
    })

    if (!res.ok) {
      toast.error(await getErrorMessage(res), { id: toastId })
      return false
    }

    toast.success(args.successMessage, { id: toastId })
    return true
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unexpected request failure"
    toast.error(message, { id: toastId })
    return false
  }
}

function HeightenedModeDialog({ action }: { action: AdminActionControlProps }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [minutes, setMinutes] = useState(15)
  const [reason, setReason] = useState("Admin UI heightened mode")

  async function onSubmit() {
    if (!action.href || pending) return

    setPending(true)
    const ok = await postJsonAction({
      href: action.href,
      method: "POST",
      payload: { minutes, reason },
      loadingMessage: "Enabling heightened mode...",
      successMessage: `Heightened mode enabled for ${minutes} minutes.`,
    })
    setPending(false)

    if (ok) {
      setOpen(false)
      router.refresh()
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="heightened-minutes">Duration in minutes</Label>
            <Input
              id="heightened-minutes"
              type="number"
              min={1}
              max={240}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value || 15))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="heightened-reason">Reason</Label>
            <Input
              id="heightened-reason"
              value={reason}
              maxLength={160}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending}>
            {pending ? "Working..." : "Enable"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OriginateTestDialog({ action }: { action: AdminActionControlProps }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [eventCode, setEventCode] = useState<"RWT" | "RMT">("RWT")

  async function onSubmit() {
    if (!action.href || pending) return

    setPending(true)
    const ok = await postJsonAction({
      href: action.href,
      method: "POST",
      payload: { event_code: eventCode },
      loadingMessage: "Originating test...",
      successMessage: `${eventCode} accepted.`,
    })
    setPending(false)

    if (ok) {
      setOpen(false)
      router.refresh()
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="originate-test-event">Test type</Label>
          <select
            id="originate-test-event"
            className={selectClassName}
            value={eventCode}
            onChange={(e) => setEventCode(e.target.value as "RWT" | "RMT")}
          >
            <option value="RWT">RWT</option>
            <option value="RMT">RMT</option>
          </select>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending}>
            {pending ? "Working..." : "Originate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OriginationFields({
  form,
  setForm,
  includeText,
  includeAudioAssetId,
}: {
  form: OriginationFormState
  setForm: React.Dispatch<React.SetStateAction<OriginationFormState>>
  includeText?: boolean
  includeAudioAssetId?: boolean
}) {
  function setField<K extends keyof OriginationFormState>(
    key: K,
    value: OriginationFormState[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="event-code">Event code</Label>
          <select
            id="event-code"
            className={selectClassName}
            value={form.eventCode}
            onChange={(e) =>
              setField("eventCode", e.target.value as OriginationFormState["eventCode"])
            }
          >
            <option value="ADR">ADR</option>
            <option value="DMO">DMO</option>
            <option value="RWT">RWT</option>
            <option value="RMT">RMT</option>
            <option value="SPS">SPS</option>
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="voice-mode">Voice mode</Label>
          <select
            id="voice-mode"
            className={selectClassName}
            value={form.voiceMode}
            onChange={(e) => setField("voiceMode", e.target.value as VoiceMode)}
          >
            <option value="voice_only">Voice only</option>
            <option value="full_eas">Full EAS</option>
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="headline">Headline</Label>
        <Input
          id="headline"
          value={form.headline}
          maxLength={160}
          onChange={(e) => setField("headline", e.target.value)}
        />
      </div>

      {includeText ? (
        <div className="space-y-2">
          <Label htmlFor="manual-text">Text</Label>
          <Textarea
            id="manual-text"
            value={form.text}
            rows={7}
            maxLength={4000}
            onChange={(e) => setField("text", e.target.value)}
          />
        </div>
      ) : null}

      {includeAudioAssetId ? (
        <div className="space-y-2">
          <Label htmlFor="audio-asset-id">Audio asset ID</Label>
          <Input
            id="audio-asset-id"
            value={form.audioAssetId}
            onChange={(e) => setField("audioAssetId", e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Tip: Upload audio first and this field will prefill from the last staged asset.
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="same-codes">SAME codes</Label>
        <Textarea
          id="same-codes"
          value={form.sameCodesText}
          rows={3}
          placeholder="006001, 024031, 051013"
          onChange={(e) => setField("sameCodesText", e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Use comma or newline separated 6-digit SAME/FIPS codes. Required only for full EAS.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <div className="space-y-2">
          <Label htmlFor="sender">Sender</Label>
          <Input
            id="sender"
            value={form.sender}
            maxLength={16}
            onChange={(e) => setField("sender", e.target.value.toUpperCase())}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="expires">Expires in minutes</Label>
          <Input
            id="expires"
            type="number"
            min={1}
            max={360}
            value={form.expiresInMinutes}
            onChange={(e) => setField("expiresInMinutes", Number(e.target.value || 30))}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="interrupt-policy">Interrupt policy</Label>
          <select
            id="interrupt-policy"
            className={selectClassName}
            value={form.interruptPolicy}
            onChange={(e) =>
              setField("interruptPolicy", e.target.value as InterruptPolicy)
            }
          >
            <option value="interrupt_then_refill">Interrupt + refill</option>
            <option value="queue_after_current_alert">Queue after alert</option>
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="heightened-override">Heightened mode</Label>
          <select
            id="heightened-override"
            className={selectClassName}
            value={form.heightened === null ? "default" : String(form.heightened)}
            onChange={(e) => {
              const v = e.target.value
              setField("heightened", v === "default" ? null : v === "true")
            }}
          >
            <option value="default">Default (config)</option>
            <option value="true">Force on</option>
            <option value="false">Force off</option>
          </select>
        </div>
      </div>
    </div>
  )
}

function validateOriginationForm(form: OriginationFormState) {
  const sameCodes = parseSameCodes(form.sameCodesText)

  if (form.voiceMode === "full_eas" && sameCodes.length === 0) {
    toast.error("Full EAS origination requires at least one SAME code.")
    return null
  }

  if (form.voiceMode === "voice_only" && sameCodes.length > 0) {
    toast.error("SAME codes are only valid for full EAS origination.")
    return null
  }

  return {
    event_code: form.eventCode,
    headline: form.headline,
    voice_mode: form.voiceMode,
    same_codes: sameCodes,
    sender: form.sender.trim() || undefined,
    expires_in_minutes: form.expiresInMinutes,
    interrupt_policy: form.interruptPolicy,
    ...(form.heightened !== null ? { heightened: form.heightened } : {}),
  }
}

function OriginateTextDialog({ action }: { action: AdminActionControlProps }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [form, setForm] = useState<OriginationFormState>(defaultOriginationForm())

  async function onSubmit() {
    if (!action.href || pending) return

    const base = validateOriginationForm(form)
    if (!base) return

    setPending(true)
    const ok = await postJsonAction({
      href: action.href,
      method: "POST",
      payload: {
        ...base,
        text: form.text,
      },
      loadingMessage: "Submitting text origination...",
      successMessage: "Text origination accepted.",
    })
    setPending(false)

    if (ok) {
      setOpen(false)
      setForm(defaultOriginationForm())
      router.refresh()
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <OriginationFields form={form} setForm={setForm} includeText />

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending}>
            {pending ? "Working..." : "Originate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function UploadAudioDialog({ action }: { action: AdminActionControlProps }) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [progress, setProgress] = useState(0)
  const [file, setFile] = useState<File | null>(null)

  async function onSubmit() {
    if (!action.href || !file || pending) return

    if (!/\.wav$/i.test(file.name)) {
      toast.error("Only .wav uploads are supported.")
      return
    }

    const href = action.href
    const method = action.method || "POST"

    setPending(true)
    setProgress(0)

    const toastId = toast.loading("Uploading WAV...")

    try {
      const normalizedFile = new File(
        [file],
        file.name,
        {
          type: "audio/wav",
          lastModified: file.lastModified,
        }
      )

      const formData = new FormData()
      formData.append("file", normalizedFile, normalizedFile.name)

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()

        xhr.open(method, href)
        xhr.timeout = AUDIO_UPLOAD_TIMEOUT_MS

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            setProgress(Math.round((event.loaded / event.total) * 100))
          }
        }

        xhr.onerror = () => reject(new Error("Upload failed."))
        xhr.onabort = () => reject(new Error("Upload aborted."))
        xhr.ontimeout = () => reject(new Error("Upload timed out. Please try again."))

        xhr.onload = () => {
          let data: Record<string, unknown> = {}
          try {
            data = JSON.parse(xhr.responseText || "{}") as Record<string, unknown>
          } catch {
            if (xhr.status < 200 || xhr.status >= 300) {
              reject(new Error(`Upload failed: ${xhr.status}`))
              return
            }
          }

          if (xhr.status >= 200 && xhr.status < 300) {
            const assetId = typeof data.asset_id === "string" ? data.asset_id : null
            const stored = assetId ? storeValue(LAST_UPLOADED_AUDIO_ASSET_KEY, assetId) : true

            toast.success("Audio staged.", {
              id: toastId,
              description: assetId
                ? `Asset ID: ${assetId}${stored ? "" : " (browser storage unavailable)"}`
                : "Upload accepted.",
            })
            resolve()
            return
          }

          const nestedError = data.error && typeof data.error === "object" && "message" in data.error
            ? data.error.message
            : null
          const message =
            typeof data.detail === "string"
              ? data.detail
              : typeof data.error === "string"
                ? data.error
                : typeof nestedError === "string"
                  ? nestedError
                  : typeof data.title === "string"
                    ? data.title
                    : `Upload failed: ${xhr.status}`
          reject(new Error(message))
        }

        xhr.send(formData)
      })

      setOpen(false)
      setFile(null)
      setProgress(0)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unexpected upload failure"
      toast.error(message, { id: toastId })
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="wav-file">WAV file</Label>
            <Input
              id="wav-file"
              type="file"
              accept=".wav,audio/wav"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </div>

          <div className="space-y-2">
            <div className="text-sm text-muted-foreground">Upload progress</div>
            <Progress value={progress} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={!file || pending}>
            {pending ? "Uploading..." : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OriginateAudioDialog({ action }: { action: AdminActionControlProps }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [form, setForm] = useState<OriginationFormState>(defaultOriginationForm())

  function onOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)

    if (!nextOpen || typeof window === "undefined") return

    const assetId = readStoredValue(LAST_UPLOADED_AUDIO_ASSET_KEY)
    if (assetId) {
      setForm((prev) => ({ ...prev, audioAssetId: prev.audioAssetId || assetId }))
    }
  }

  async function onSubmit() {
    if (!action.href || pending) return

    const base = validateOriginationForm(form)
    if (!base) return

    setPending(true)
    const ok = await postJsonAction({
      href: action.href,
      method: "POST",
      payload: {
        ...base,
        audio_asset_id: form.audioAssetId,
      },
      loadingMessage: "Submitting audio origination...",
      successMessage: "Audio origination accepted.",
    })
    setPending(false)

    if (ok) {
      setOpen(false)
      setForm(defaultOriginationForm())
      router.refresh()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <OriginationFields form={form} setForm={setForm} includeAudioAssetId />

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending}>
            {pending ? "Working..." : "Originate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}


type InsertKind = "text" | "audio"
type InsertPlacement = "after_time" | "after_status" | "end_of_rotation"
type InsertRepeatMode = "once" | "every_n_rotations"

type CycleInsertFormState = {
  title: string
  text: string
  audioAssetId: string
  placement: InsertPlacement
  startAfter: string
  expiresAt: string
  repeatMode: InsertRepeatMode
  everyNRotations: number
  maxAirings: number
  deferDuringActiveAlerts: boolean
}

type CycleInsertSnapshot = {
  insert_id: string
  kind: InsertKind
  title: string
  placement: InsertPlacement
  start_after: string | null
  expires_at: string
  repeat: {
    mode?: InsertRepeatMode
    every_n_rotations?: number
    max_airings?: number
  }
  defer_during_active_alerts: boolean
  status: string
  actor: string
  created_at: string
  updated_at: string
  last_aired_at: string | null
  airing_count: number
  max_airings: number
  duration_seconds: number
  estimated_next_air_at: string | null
  estimate_confidence: string | null
  estimate_window_seconds: number | null
  audio_asset_id: string | null
}

function pad2(value: number) {
  return String(value).padStart(2, "0")
}

function dateTimeLocalValue(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function minutesFromNowLocalValue(minutes: number) {
  return dateTimeLocalValue(new Date(Date.now() + minutes * 60_000))
}

function defaultCycleInsertForm(): CycleInsertFormState {
  return {
    title: "",
    text: "",
    audioAssetId: "",
    placement: "after_time",
    startAfter: "",
    expiresAt: minutesFromNowLocalValue(120),
    repeatMode: "once",
    everyNRotations: 1,
    maxAirings: 1,
    deferDuringActiveAlerts: true,
  }
}

function localDateTimeToIso(value: string, label: string) {
  if (!value.trim()) {
    toast.error(`${label} is required.`)
    return null
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    toast.error(`${label} is not a valid date/time.`)
    return null
  }

  return date.toISOString()
}

function optionalLocalDateTimeToIso(value: string, label: string) {
  if (!value.trim()) return undefined
  return localDateTimeToIso(value, label) ?? null
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "Not set"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function formatDuration(seconds: number | null | undefined) {
  if (typeof seconds !== "number" || Number.isNaN(seconds)) return "unknown length"
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.round(seconds % 60)
  return `${minutes}m ${remainder}s`
}

function placementLabel(value: InsertPlacement | string) {
  switch (value) {
    case "after_time":
      return "After time marker"
    case "after_status":
      return "After status segment"
    case "end_of_rotation":
      return "End of rotation"
    default:
      return value
  }
}

function repeatLabel(insert: CycleInsertSnapshot) {
  const mode = insert.repeat?.mode || "once"
  if (mode === "every_n_rotations") {
    const every = insert.repeat?.every_n_rotations || 1
    return `Every ${every} rotation${every === 1 ? "" : "s"}`
  }
  return "Once"
}

function CycleInsertFields({
  form,
  setForm,
  kind,
}: {
  form: CycleInsertFormState
  setForm: React.Dispatch<React.SetStateAction<CycleInsertFormState>>
  kind: InsertKind
}) {
  function setField<K extends keyof CycleInsertFormState>(
    key: K,
    value: CycleInsertFormState[K]
  ) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`cycle-insert-${kind}-title`}>Title</Label>
        <Input
          id={`cycle-insert-${kind}-title`}
          value={form.title}
          maxLength={160}
          placeholder="Cycle insert title"
          onChange={(e) => setField("title", e.target.value)}
        />
      </div>

      {kind === "text" ? (
        <div className="space-y-2">
          <Label htmlFor="cycle-insert-text">Spoken text</Label>
          <Textarea
            id="cycle-insert-text"
            value={form.text}
            rows={7}
            maxLength={2000}
            onChange={(e) => setField("text", e.target.value)}
          />
        </div>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="cycle-insert-audio-asset-id">Audio asset ID</Label>
          <Input
            id="cycle-insert-audio-asset-id"
            value={form.audioAssetId}
            onChange={(e) => setField("audioAssetId", e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Upload audio first and this field will prefill from the last staged asset.
          </p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-placement`}>Placement</Label>
          <select
            id={`cycle-insert-${kind}-placement`}
            className={selectClassName}
            value={form.placement}
            onChange={(e) => setField("placement", e.target.value as InsertPlacement)}
          >
            <option value="after_time">After time marker</option>
            <option value="after_status">After status segment</option>
            <option value="end_of_rotation">End of rotation</option>
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-start-after`}>Start after</Label>
          <Input
            id={`cycle-insert-${kind}-start-after`}
            type="datetime-local"
            value={form.startAfter}
            onChange={(e) => setField("startAfter", e.target.value)}
          />
          <p className="text-xs text-muted-foreground">Optional. Blank means eligible now.</p>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-expires-at`}>Expires at</Label>
          <Input
            id={`cycle-insert-${kind}-expires-at`}
            type="datetime-local"
            value={form.expiresAt}
            onChange={(e) => setField("expiresAt", e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-repeat-mode`}>Repeat</Label>
          <select
            id={`cycle-insert-${kind}-repeat-mode`}
            className={selectClassName}
            value={form.repeatMode}
            onChange={(e) => setField("repeatMode", e.target.value as InsertRepeatMode)}
          >
            <option value="once">Once</option>
            <option value="every_n_rotations">Every N rotations</option>
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-every-rotations`}>Every rotations</Label>
          <Input
            id={`cycle-insert-${kind}-every-rotations`}
            type="number"
            min={1}
            max={1440}
            disabled={form.repeatMode === "once"}
            value={form.everyNRotations}
            onChange={(e) => setField("everyNRotations", Number(e.target.value || 1))}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`cycle-insert-${kind}-max-airings`}>Max airings</Label>
          <Input
            id={`cycle-insert-${kind}-max-airings`}
            type="number"
            min={1}
            max={100}
            disabled={form.repeatMode === "once"}
            value={form.maxAirings}
            onChange={(e) => setField("maxAirings", Number(e.target.value || 1))}
          />
        </div>
      </div>

      <label className="flex items-start gap-3 rounded-xl border bg-background/40 px-3 py-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={form.deferDuringActiveAlerts}
          onChange={(e) => setField("deferDuringActiveAlerts", e.target.checked)}
        />
        <span>
          <span className="font-medium">Defer during active alerts</span>
          <span className="mt-1 block text-xs text-muted-foreground">
            Keep this enabled for routine inserts so alert-focused cycle behavior stays clean.
          </span>
        </span>
      </label>
    </div>
  )
}

function buildCycleInsertPayload(form: CycleInsertFormState, kind: InsertKind) {
  const title = form.title.trim()
  if (!title) {
    toast.error("Insert title is required.")
    return null
  }

  if (kind === "text" && !form.text.trim()) {
    toast.error("Text insert content is required.")
    return null
  }

  if (kind === "audio" && !form.audioAssetId.trim()) {
    toast.error("Audio asset ID is required.")
    return null
  }

  const startAfter = optionalLocalDateTimeToIso(form.startAfter, "Start after")
  if (startAfter === null) return null

  const expiresAt = localDateTimeToIso(form.expiresAt, "Expiration")
  if (!expiresAt) return null

  const repeat = {
    mode: form.repeatMode,
    every_n_rotations: form.repeatMode === "once" ? 1 : form.everyNRotations,
    max_airings: form.repeatMode === "once" ? 1 : form.maxAirings,
  }

  return {
    title,
    placement: form.placement,
    ...(startAfter ? { start_after: startAfter } : {}),
    expires_at: expiresAt,
    repeat,
    defer_during_active_alerts: form.deferDuringActiveAlerts,
    ...(kind === "text"
      ? { text: form.text.trim() }
      : { audio_asset_id: form.audioAssetId.trim() }),
  }
}

function CycleInsertDialog({
  action,
  kind,
}: {
  action: AdminActionControlProps
  kind: InsertKind
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [form, setForm] = useState<CycleInsertFormState>(defaultCycleInsertForm())

  function onOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)

    if (!nextOpen) return

    setForm((prev) => ({
      ...prev,
      expiresAt: prev.expiresAt || minutesFromNowLocalValue(120),
    }))

    if (kind !== "audio" || typeof window === "undefined") return

    const assetId = readStoredValue(LAST_UPLOADED_AUDIO_ASSET_KEY)
    if (assetId) {
      setForm((prev) => ({ ...prev, audioAssetId: prev.audioAssetId || assetId }))
    }
  }

  async function onSubmit() {
    if (!action.href || pending) return

    const payload = buildCycleInsertPayload(form, kind)
    if (!payload) return

    setPending(true)
    const ok = await postJsonAction({
      href: action.href,
      method: "POST",
      payload,
      loadingMessage: `Scheduling ${kind} insert...`,
      successMessage: `${kind === "text" ? "Text" : "Audio"} cycle insert accepted.`,
    })
    setPending(false)

    if (ok) {
      setOpen(false)
      setForm(defaultCycleInsertForm())
      router.refresh()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <TriggerButton label="Schedule" />
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <CycleInsertFields form={form} setForm={setForm} kind={kind} />

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending}>
            {pending ? "Working..." : "Schedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CycleInsertManagerDialog({ action }: { action: AdminActionControlProps }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [includeInactive, setIncludeInactive] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inserts, setInserts] = useState<CycleInsertSnapshot[]>([])
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  async function loadInserts(nextIncludeInactive = includeInactive) {
    if (!action.href) return

    setLoading(true)
    setError(null)

    try {
      const res = await fetchWithTimeout(
        `${action.href}?include_inactive=${nextIncludeInactive ? "true" : "false"}&limit=100`,
        { cache: "no-store" }
      )

      if (!res.ok) {
        setError(await getErrorMessage(res))
        setInserts([])
        return
      }

      const data = await res.json() as { inserts?: CycleInsertSnapshot[] }
      setInserts(Array.isArray(data.inserts) ? data.inserts : [])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load inserts.")
      setInserts([])
    } finally {
      setLoading(false)
    }
  }

  function onOpenChange(nextOpen: boolean) {
    setOpen(nextOpen)
    if (nextOpen) void loadInserts()
  }

  async function cancelInsert(insertId: string) {
    if (!action.href || cancellingId) return

    setCancellingId(insertId)
    const toastId = toast.loading("Cancelling insert...")

    try {
      const res = await fetchWithTimeout(`${action.href}/${encodeURIComponent(insertId)}`, {
        method: "DELETE",
        cache: "no-store",
      })

      if (!res.ok) {
        toast.error(await getErrorMessage(res), { id: toastId })
        return
      }

      toast.success("Insert cancelled.", { id: toastId })
      await loadInserts()
      router.refresh()
    } catch (cancelError) {
      const message = cancelError instanceof Error ? cancelError.message : "Cancel failed."
      toast.error(message, { id: toastId })
    } finally {
      setCancellingId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <TriggerButton label="Open" />
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/40 px-3 py-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => {
                  const next = e.target.checked
                  setIncludeInactive(next)
                  void loadInserts(next)
                }}
              />
              Include inactive inserts
            </label>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadInserts()}
              disabled={loading}
              className="rounded-full"
            >
              {loading ? "Loading..." : "Refresh"}
            </Button>
          </div>

          {error ? (
            <div className="rounded-xl border bg-background/40 px-3 py-3 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          {!error && loading ? (
            <div className="rounded-xl border bg-background/40 px-3 py-3 text-sm text-muted-foreground">
              Loading cycle inserts...
            </div>
          ) : null}

          {!error && !loading && inserts.length === 0 ? (
            <div className="rounded-xl border bg-background/40 px-3 py-3 text-sm text-muted-foreground">
              No cycle inserts matched this view.
            </div>
          ) : null}

          {!error && !loading && inserts.length > 0 ? (
            <div className="space-y-2">
              {inserts.map((insert) => (
                <div key={insert.insert_id} className="rounded-xl border bg-background/40 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="font-medium leading-tight">{insert.title}</div>
                        <span className="rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          {insert.kind}
                        </span>
                        <span className="rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          {insert.status}
                        </span>
                      </div>

                      <div className="mt-2 grid gap-1 text-xs text-muted-foreground md:grid-cols-2">
                        <div>ID: {insert.insert_id}</div>
                        <div>Placement: {placementLabel(insert.placement)}</div>
                        <div>Repeat: {repeatLabel(insert)}</div>
                        <div>Airings: {insert.airing_count} / {insert.max_airings}</div>
                        <div>Eligible: {formatDateTime(insert.start_after)}</div>
                        <div>Expires: {formatDateTime(insert.expires_at)}</div>
                        <div>Next estimate: {formatDateTime(insert.estimated_next_air_at)}</div>
                        <div>Duration: {formatDuration(insert.duration_seconds)}</div>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void cancelInsert(insert.insert_id)}
                      disabled={insert.status !== "active" || cancellingId === insert.insert_id}
                      className="rounded-full"
                    >
                      {cancellingId === insert.insert_id ? "Cancelling..." : "Cancel"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InspectJsonDialog({ action }: { action: AdminActionControlProps }) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<string>("")

  async function onOpen() {
    if (!action.href) return
    setOpen(true)
    setPending(true)
    setResult("")
    try {
      const res = await fetchWithTimeout(action.href, { method: "GET", cache: "no-store" })
      const text = await res.text()
      if (!res.ok) {
        setResult(`Request failed: ${res.status}\n${text}`)
        return
      }
      try {
        setResult(JSON.stringify(JSON.parse(text), null, 2))
      } catch {
        setResult(text)
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : "Request failed.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton onClick={() => void onOpen()} />
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>
        {pending ? <p className="text-sm text-muted-foreground">Loading...</p> : null}
        {result ? (
          <pre className="max-h-96 overflow-auto rounded-md border bg-muted/50 p-3 text-xs">{result}</pre>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EventsStreamDialog({ action }: { action: AdminActionControlProps }) {
  const [open, setOpen] = useState(false)
  const [lines, setLines] = useState<string[]>([])
  const [running, setRunning] = useState(false)

  async function onOpen() {
    if (!action.href || !action.href.startsWith("/api/modules/seasonalweather/")) return
    setOpen(true)
    setLines([])
    setRunning(true)
    try {
      const res = await fetchWithTimeout(action.href, { cache: "no-store" }, 600_000)
      if (!res.ok || !res.body) {
        setLines([`Request failed: ${res.status}`])
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        setLines((prev) => [...prev.slice(-199), ...chunk.split(/\n/).filter(Boolean)])
      }
    } catch (error) {
      setLines((prev) => [...prev, error instanceof Error ? error.message : "Stream failed."])
    } finally {
      setRunning(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton onClick={() => void onOpen()} />
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>
        <div className="max-h-96 overflow-auto rounded-md border bg-muted/50 p-3 text-xs">
          {running ? "Listening for events..." : "Stream closed."}
          {lines.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InspectInputDialog({ action }: { action: AdminActionControlProps }) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [input, setInput] = useState("")
  const [result, setResult] = useState("")

  async function onSubmit() {
    if (!action.href || !input.trim() || pending) return
    const href = `${action.href}${encodeURIComponent(input.trim())}${action.pathSuffix ?? ""}`
    setPending(true)
    setResult("")
    try {
      if (action.method === "POST") {
        const ok = await postJsonAction({
          href,
          method: "POST",
          payload: {},
          loadingMessage: `${action.label} in progress...`,
          successMessage: `${action.label} accepted.`,
        })
        if (ok) setOpen(false)
        return
      }
      const res = await fetchWithTimeout(href, { method: "GET", cache: "no-store" })
      const text = await res.text()
      if (!res.ok) {
        setResult(`Request failed: ${res.status}\n${text}`)
        return
      }
      try {
        setResult(JSON.stringify(JSON.parse(text), null, 2))
      } catch {
        setResult(text)
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : "Request failed.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <TriggerButton />
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{action.label}</DialogTitle>
          <DialogDescription>{action.summary}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>Identifier</Label>
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Key or ID" />
        </div>
        {pending ? <p className="text-sm text-muted-foreground">Loading...</p> : null}
        {result ? (
          <pre className="max-h-96 overflow-auto rounded-md border bg-muted/50 p-3 text-xs">{result}</pre>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
          <Button onClick={() => void onSubmit()} disabled={pending || !input.trim()}>
            {pending ? "Working..." : "Run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AdminActionControl(action: AdminActionControlProps) {
  switch (action.dialogType) {
    case "heightened-mode":
      return <HeightenedModeDialog action={action} />
    case "originate-test":
      return <OriginateTestDialog action={action} />
    case "originate-text":
      return <OriginateTextDialog action={action} />
    case "upload-audio":
      return <UploadAudioDialog action={action} />
    case "originate-audio":
      return <OriginateAudioDialog action={action} />
    case "cycle-insert-text":
      return <CycleInsertDialog action={action} kind="text" />
    case "cycle-insert-audio":
      return <CycleInsertDialog action={action} kind="audio" />
    case "cycle-inserts-manager":
      return <CycleInsertManagerDialog action={action} />
    case "inspect-json":
      return <InspectJsonDialog action={action} />
    case "events-stream":
      return <EventsStreamDialog action={action} />
    case "inspect-input":
      return <InspectInputDialog action={action} />
    default:
      return (
        <AdminActionButton
          href={action.href}
          method={action.method}
          confirm={action.confirm}
          label="Run"
        />
      )
  }
}
