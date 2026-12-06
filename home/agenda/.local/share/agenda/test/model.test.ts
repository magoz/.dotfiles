// The panel's Model.js (in the omarchy package, next to the bar module), run
// under bun the way Omarchy tests its own Model.js files under node.
import { beforeAll, describe, expect, test } from "bun:test"
import { createRequire } from "node:module"
import { join } from "node:path"

type Event = { calendar: string; color: string; title: string; allDay: boolean; start: string; end: string }
type Index = { byDay: Record<string, ReadonlyArray<Event>>; dots: Record<string, ReadonlyArray<string>> }
type Model = {
  daysOf: (event: Event) => ReadonlyArray<string>
  buildIndex: (events: ReadonlyArray<Event>) => Index
  agendaDays: (index: Index, from: string, span: number, maxEvents: number) => ReadonlyArray<{ key: string; events: ReadonlyArray<Event> }>
  dayName: (key: string, today: string) => string
  timeLabel: (event: Event, key: string) => string
  problem: (file: unknown) => string
}

const FUNCTIONS = ["daysOf", "buildIndex", "agendaDays", "dayName", "timeLabel", "problem"]

const isModel = (value: unknown): value is Model =>
  typeof value === "object" &&
  value !== null &&
  FUNCTIONS.every((name) => name in value && typeof Reflect.get(value, name) === "function")

const loaded: unknown = createRequire(import.meta.url)(
  join(import.meta.dir, "../../../../../omarchy/.config/omarchy/bar/modules/agenda/Model.js"),
)
if (!isModel(loaded)) throw new Error("Model.js lacks the panel's functions")
const model: Model = loaded

const event = (title: string, start: string, end: string, color = "#111111"): Event => ({
  calendar: "Personal",
  color,
  title,
  allDay: !start.includes("T"),
  start,
  end,
})

beforeAll(() => {
  if (process.env["TZ"] !== "Europe/Stockholm") throw new Error("run with TZ=Europe/Stockholm (bun run test)")
})

describe("daysOf", () => {
  test("all-day events cover their dates, end exclusive", () => {
    expect(model.daysOf(event("Trip", "2026-12-24", "2026-12-27"))).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"])
  })

  test("timed events cover local days, and one ending at midnight stays off the next", () => {
    // 23:00–01:00 Stockholm.
    expect(model.daysOf(event("Late", "2026-12-06T22:00:00.000Z", "2026-12-07T00:00:00.000Z"))).toEqual([
      "2026-12-06",
      "2026-12-07",
    ])
    expect(model.daysOf(event("Evening", "2026-12-06T19:00:00.000Z", "2026-12-06T23:00:00.000Z"))).toEqual(["2026-12-06"])
  })
})

describe("buildIndex and agendaDays", () => {
  const events = [
    event("Standup", "2026-12-07T08:00:00.000Z", "2026-12-07T08:30:00.000Z", "#aa0000"),
    event("Holiday", "2026-12-07", "2026-12-08", "#00aa00"),
    event("Lunch", "2026-12-07T11:00:00.000Z", "2026-12-07T12:00:00.000Z", "#aa0000"),
    event("Later", "2026-12-20T11:00:00.000Z", "2026-12-20T12:00:00.000Z"),
  ]
  const index = model.buildIndex(events)

  test("orders a day all-day first, then by start, and dots each color once", () => {
    expect(index.byDay["2026-12-07"]?.map((e) => e.title)).toEqual(["Holiday", "Standup", "Lunch"])
    expect(index.dots["2026-12-07"]).toEqual(["#00aa00", "#aa0000"])
  })

  test("lists the selected day even when empty, then only days with events within the span", () => {
    expect(model.agendaDays(index, "2026-12-06", 7, 20).map((d) => d.key)).toEqual(["2026-12-06", "2026-12-07"])
    expect(model.agendaDays(index, "2026-12-06", 15, 20).map((d) => d.key)).toEqual(["2026-12-06", "2026-12-07", "2026-12-20"])
  })
})

describe("labels", () => {
  test("names nearby days", () => {
    expect(model.dayName("2026-12-06", "2026-12-06")).toBe("Today")
    expect(model.dayName("2026-12-07", "2026-12-06")).toBe("Tomorrow")
    expect(model.dayName("2026-12-09", "2026-12-06")).toBe("Wednesday")
  })

  test("times a day's slice of an event", () => {
    const late = event("Late", "2026-12-06T21:00:00.000Z", "2026-12-07T01:00:00.000Z")
    expect(model.timeLabel(late, "2026-12-06")).toBe("From 22:00")
    expect(model.timeLabel(late, "2026-12-07")).toBe("Until 02:00")
    expect(model.timeLabel(event("Standup", "2026-12-07T08:00:00.000Z", "2026-12-07T08:30:00.000Z"), "2026-12-07")).toBe(
      "09:00 – 09:30",
    )
    expect(model.timeLabel(event("Holiday", "2026-12-07", "2026-12-08"), "2026-12-07")).toBe("All day")
  })

  test("explains a missing file and failed calendars", () => {
    expect(model.problem(null)).toContain("calendars.json")
    expect(model.problem({ error: null, calendars: [{ name: "Work", ok: false, error: "HTTP 404" }] })).toBe("Work: HTTP 404")
    expect(model.problem({ error: null, calendars: [{ name: "Work", ok: true, error: null }] })).toBe("")
  })
})
