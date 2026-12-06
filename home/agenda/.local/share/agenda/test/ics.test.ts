import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ConfigError, PALETTE, parseConfig } from "../src/config.ts"
import { googleCalendarId, parseCalendar } from "../src/ics.ts"

const fixture = readFileSync(join(import.meta.dir, "fixtures", "google.ics"), "utf8")

const calendar = {
  name: "Personal",
  url: "https://calendar.google.com/calendar/ical/me%40example.com/private-abc/basic.ics",
  color: "#7aa2f7",
  account: null,
}

const december = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") }

const events = parseCalendar(fixture, calendar, [], december)
const titled = (title: string) => events.filter((event) => event.title === title)

describe("parseCalendar", () => {
  test("expands a weekly series in the window, minus EXDATEs and cancelled occurrences", () => {
    // Mondays in December 2026: 7 (EXDATE), 14 (moved), 21 (cancelled), 28.
    expect(titled("Standup").map((event) => event.start)).toEqual(["2026-12-28T08:00:00.000Z"])
  })

  test("applies a moved occurrence", () => {
    const [moved] = titled("Standup (moved)")
    expect(moved?.start).toBe("2026-12-14T10:00:00.000Z")
    expect(moved?.end).toBe("2026-12-14T10:30:00.000Z")
    // An exception inherits nothing it doesn't restate, but its series' id stays.
    expect(moved?.url).toContain("eid=")
  })

  test("keeps zoned times in UTC, honoring DST in the VTIMEZONE", () => {
    const november = parseCalendar(fixture, calendar, [], {
      start: new Date("2026-11-02T00:00:00Z"),
      end: new Date("2026-11-03T00:00:00Z"),
    })
    // 09:00 CET (+01:00) on 2 November.
    expect(november.map((event) => event.start)).toEqual(["2026-11-02T08:00:00.000Z"])
  })

  test("reports all-day events as local dates with an exclusive end", () => {
    const [christmas] = titled("Christmas")
    expect(christmas).toMatchObject({ allDay: true, start: "2026-12-24", end: "2026-12-27" })
  })

  test("hides events the calendar's owner declined", () => {
    expect(titled("Boring meeting")).toEqual([])
  })

  test("hides events declined by a configured address", () => {
    const other = parseCalendar(fixture.replace("X-WR-CALNAME:me@example.com", "X-WR-CALNAME:Work"), calendar, [], december)
    expect(other.some((event) => event.title === "Boring meeting")).toBe(true)
    const configured = parseCalendar(
      fixture.replace("X-WR-CALNAME:me@example.com", "X-WR-CALNAME:Work"),
      calendar,
      ["me@example.com"],
      december,
    )
    expect(configured.some((event) => event.title === "Boring meeting")).toBe(false)
  })

  test("finds meeting links in the Google conference field and in descriptions", () => {
    expect(titled("Standup")[0]?.meeting).toBe("https://meet.google.com/abc-defg-hij")
    expect(titled("Zoom call")[0]?.meeting).toBe("https://us02web.zoom.us/j/123456789?pwd=abc")
  })

  test("links Google events by eid, with the recurrence's original start", () => {
    const url = new URL(titled("Standup")[0]?.url ?? "")
    expect(url.searchParams.get("authuser")).toBe("me@example.com")
    const eid = url.searchParams.get("eid") ?? ""
    expect(Buffer.from(eid, "base64").toString()).toBe("weekly123_20261228T080000Z me@example.com")
  })

  test("links events without a Google id to their day", () => {
    expect(titled("Zoom call")[0]?.url).toBe("https://calendar.google.com/calendar/r/day/2026/12/11?authuser=me%40example.com")
  })

  test("leaves out events outside the window", () => {
    expect(titled("Old")).toEqual([])
  })
})

describe("googleCalendarId", () => {
  test("decodes the id from a secret link", () => {
    expect(googleCalendarId(calendar.url)).toBe("me@example.com")
    expect(googleCalendarId("https://example.com/cal.ics")).toBeNull()
  })
})

describe("parseConfig", () => {
  test("fills colors from the palette and normalizes emails", () => {
    const config = parseConfig({
      emails: [" Me@Example.com "],
      calendars: [{ name: "A", url: "https://a.example/a.ics" }, { name: "B", url: "https://b.example/b.ics", color: "#112233" }],
    })
    expect(config.emails).toEqual(["me@example.com"])
    expect(config.calendars.map((c) => c.color)).toEqual([PALETTE[0], "#112233"])
  })

  test("rejects what it can't use", () => {
    expect(() => parseConfig({ calendars: [{ name: "A", url: "http://insecure" }] })).toThrow(ConfigError)
    expect(() => parseConfig({ calendars: [{ name: "A", url: "https://x/a" }, { name: "A", url: "https://x/b" }] })).toThrow(
      ConfigError,
    )
    expect(() => parseConfig({ calendars: [{ name: "A", url: "https://x/a", color: "blue" }] })).toThrow(ConfigError)
  })
})
