// agenda sync: read every calendar in ~/.config/agenda/calendars.json and
// write the occurrences around now to ~/.cache/agenda/events.json, which the
// clock panel in the Omarchy bar watches. A calendar that fails to download
// keeps its last good events and reports the error. Run by agenda.timer.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { type CalendarConfig, type Config, ConfigError, parseConfig } from "./config.ts"
import { type AgendaEvent, parseCalendar, type Window } from "./ics.ts"

type CalendarStatus = {
  readonly name: string
  readonly color: string
  readonly ok: boolean
  readonly error: string | null
  readonly fetchedAt: string | null
}

type AgendaFile = {
  readonly version: 1
  readonly generatedAt: string
  readonly error: string | null
  readonly calendars: ReadonlyArray<CalendarStatus>
  readonly events: ReadonlyArray<AgendaEvent>
}

const FETCH_TIMEOUT_MS = 20_000

const configPath = join(process.env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config"), "agenda", "calendars.json")
const outputPath = join(process.env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache"), "agenda", "events.json")

// The month before this one through four months ahead: room to step the
// panel's month grid both ways and still see what's on.
export const syncWindow = (now: Date): Window => ({
  start: new Date(now.getFullYear(), now.getMonth() - 1, 1),
  end: new Date(now.getFullYear(), now.getMonth() + 4, 1),
})

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const readConfig = async (): Promise<Config> => {
  let text: string
  try {
    text = await readFile(configPath, "utf8")
  } catch {
    throw new ConfigError(`no ${configPath}`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new ConfigError(`${configPath} is not valid JSON: ${message(error)}`)
  }
  return parseConfig(json)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isNullableString = (value: unknown): value is string | null => value === null || typeof value === "string"

const isAgendaEvent = (value: unknown): value is AgendaEvent =>
  isRecord(value) &&
  typeof value["calendar"] === "string" &&
  typeof value["color"] === "string" &&
  typeof value["title"] === "string" &&
  typeof value["allDay"] === "boolean" &&
  typeof value["start"] === "string" &&
  typeof value["end"] === "string" &&
  isNullableString(value["location"]) &&
  isNullableString(value["meeting"]) &&
  typeof value["url"] === "string"

const isCalendarStatus = (value: unknown): value is CalendarStatus =>
  isRecord(value) &&
  typeof value["name"] === "string" &&
  typeof value["color"] === "string" &&
  typeof value["ok"] === "boolean" &&
  isNullableString(value["error"]) &&
  isNullableString(value["fetchedAt"])

type Previous = { readonly calendars: ReadonlyArray<CalendarStatus>; readonly events: ReadonlyArray<AgendaEvent> }

// The last file written, if any, to fall back on per calendar.
const readPrevious = async (): Promise<Previous | null> => {
  let json: unknown
  try {
    json = JSON.parse(await readFile(outputPath, "utf8"))
  } catch {
    return null
  }
  if (!isRecord(json) || json["version"] !== 1) return null
  const events = json["events"]
  const calendars = json["calendars"]
  if (!Array.isArray(events) || !Array.isArray(calendars)) return null
  return { calendars: calendars.filter(isCalendarStatus), events: events.filter(isAgendaEvent) }
}

const download = async (url: string): Promise<string> => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { "user-agent": "agenda (omarchy clock panel)" },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const text = await response.text()
  if (!text.startsWith("BEGIN:VCALENDAR")) throw new Error("not an iCal file (is the link still valid?)")
  return text
}

type CalendarResult = { readonly status: CalendarStatus; readonly events: ReadonlyArray<AgendaEvent> }

const syncCalendar = async (
  calendar: CalendarConfig,
  config: Config,
  window: Window,
  previous: Previous | null,
  now: Date,
): Promise<CalendarResult> => {
  try {
    const events = parseCalendar(await download(calendar.url), calendar, config.emails, window)
    return {
      status: { name: calendar.name, color: calendar.color, ok: true, error: null, fetchedAt: now.toISOString() },
      events,
    }
  } catch (error) {
    const before = previous?.calendars.find((status) => status.name === calendar.name)
    return {
      status: { name: calendar.name, color: calendar.color, ok: false, error: message(error), fetchedAt: before?.fetchedAt ?? null },
      // Recolored in case only the color changed since.
      events: (previous?.events ?? [])
        .filter((event) => event.calendar === calendar.name)
        .map((event) => ({ ...event, color: calendar.color })),
    }
  }
}

const write = async (file: AgendaFile): Promise<void> => {
  await mkdir(dirname(outputPath), { recursive: true })
  const temporary = `${outputPath}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(file, null, 1)}\n`)
  await rename(temporary, outputPath)
}

const sync = async (): Promise<number> => {
  const now = new Date()
  let config: Config
  try {
    config = await readConfig()
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    // Written out so the panel can say why it's empty.
    await write({ version: 1, generatedAt: now.toISOString(), error: error.message, calendars: [], events: [] })
    console.error(`agenda: ${error.message}`)
    return 1
  }

  const window = syncWindow(now)
  const previous = await readPrevious()
  const results = await Promise.all(config.calendars.map((calendar) => syncCalendar(calendar, config, window, previous, now)))
  const events = results
    .flatMap((result) => result.events)
    .toSorted((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title))
  await write({
    version: 1,
    generatedAt: now.toISOString(),
    error: null,
    calendars: results.map((result) => result.status),
    events,
  })

  for (const { status, events: calendarEvents } of results)
    console.error(`agenda: ${status.name}: ${status.ok ? `${calendarEvents.length} events` : `failed (${status.error})`}`)
  return results.every((result) => result.status.ok) ? 0 : 1
}

const main = async (): Promise<number> => {
  const command = process.argv[2] ?? "sync"
  if (command === "sync") return sync()
  console.error("usage: agenda [sync]")
  return 2
}

if (import.meta.main) process.exit(await main())
