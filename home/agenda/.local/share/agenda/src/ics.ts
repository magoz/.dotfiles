// One calendar's iCal text -> the event occurrences inside a window.
//
// ical.js expands recurrences, applies EXDATEs and moved or edited
// occurrences (RECURRENCE-ID), and converts zoned times with the calendar's
// own VTIMEZONEs. Here: what to keep (not cancelled, not declined by me) and
// what the panel needs from each occurrence.

import ICAL from "ical.js"
import type { CalendarConfig } from "./config.ts"

export type AgendaEvent = {
  readonly calendar: string
  readonly color: string
  readonly title: string
  // All-day: local dates "2026-12-24" with an exclusive end. Timed: UTC instants.
  readonly allDay: boolean
  readonly start: string
  readonly end: string
  readonly location: string | null
  // A video call link (Meet, Zoom, Teams, Whereby), opened in preference to the event.
  readonly meeting: string | null
  // The event's day in Fastmail's calendar.
  readonly url: string
}

export type Window = { readonly start: Date; readonly end: Date }

// A daily event years old walks every day since it began; past this many
// occurrences it is abandoned rather than allowed to stall the sync.
const MAX_OCCURRENCES = 20_000

const MEETING_LINK =
  /https:\/\/(?:meet\.google\.com\/[a-z-]+|[\w.-]*zoom\.us\/(?:j|my|w)\/[^\s<>"]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"]+|whereby\.com\/[^\s<>"]+)/i

const pad = (value: number, width = 2): string => String(value).padStart(width, "0")

const dateKey = (time: ICAL.Time): string => `${pad(time.year, 4)}-${pad(time.month)}-${pad(time.day)}`

const textOf = (component: ICAL.Component, name: string): string | null => {
  const value = component.getFirstPropertyValue(name)
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed === "" ? null : trimmed
}

const meetingLink = (component: ICAL.Component): string | null => {
  const conference = textOf(component, "x-google-conference")
  if (conference !== null && conference.startsWith("https://")) return conference
  for (const field of ["location", "description"]) {
    const match = MEETING_LINK.exec(textOf(component, field) ?? "")
    if (match) return match[0]
  }
  return null
}

const parameterText = (property: ICAL.Property, name: string): string => {
  const value = property.getParameter(name)
  return typeof value === "string" ? value : ""
}

const declinedBy = (component: ICAL.Component, emails: ReadonlySet<string>): boolean =>
  component.getAllProperties("attendee").some((attendee) => {
    const value = attendee.getFirstValue()
    const email = typeof value === "string" ? value.replace(/^mailto:/i, "").toLowerCase() : ""
    return emails.has(email) && parameterText(attendee, "partstat").toUpperCase() === "DECLINED"
  })

// The published feed carries no id Fastmail can open an event by, so an event
// opens its day.
const dayUrl = (start: ICAL.Time): string => {
  const local = start.isDate ? start : ICAL.Time.fromJSDate(start.toJSDate(), false)
  return `https://app.fastmail.com/calendar/day/${dateKey(local)}`
}

type Occurrence = { readonly item: ICAL.Event; readonly start: ICAL.Time; readonly end: ICAL.Time }

const occurrencesIn = (event: ICAL.Event, window: Window): ReadonlyArray<Occurrence> => {
  const windowStart = ICAL.Time.fromJSDate(window.start, true)
  const windowEnd = ICAL.Time.fromJSDate(window.end, true)
  const overlaps = (start: ICAL.Time, end: ICAL.Time): boolean =>
    start.toJSDate() < window.end && end.toJSDate() > window.start

  if (!event.isRecurring()) {
    const end = event.endDate ?? event.startDate
    return overlaps(event.startDate, end) ? [{ item: event, start: event.startDate, end }] : []
  }

  const found: Array<Occurrence> = []
  const expansion = event.iterator()
  for (let count = 0; count < MAX_OCCURRENCES; count++) {
    const next = expansion.next()
    if (!next || next.compare(windowEnd) >= 0) break
    const details = event.getOccurrenceDetails(next)
    // Occurrences that began before the window can still run into it.
    if (details.endDate.compare(windowStart) <= 0 && details.startDate.compare(windowStart) < 0) continue
    if (overlaps(details.startDate, details.endDate))
      found.push({ item: details.item, start: details.startDate, end: details.endDate })
  }
  return found
}

export const parseCalendar = (
  text: string,
  calendar: CalendarConfig,
  emails: ReadonlyArray<string>,
  window: Window,
): ReadonlyArray<AgendaEvent> => {
  const root = ICAL.Component.fromString(text)
  for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone)

  // A primary calendar is named after its owner, whose declines count too.
  const owner = textOf(root, "x-wr-calname")
  const me = new Set(emails)
  if (owner !== null && owner.includes("@")) me.add(owner.toLowerCase())

  const masters = new Map<string, ICAL.Event>()
  const exceptions: Array<ICAL.Event> = []
  for (const component of root.getAllSubcomponents("vevent")) {
    const event = new ICAL.Event(component)
    if (event.isRecurrenceException()) exceptions.push(event)
    else masters.set(event.uid, event)
  }
  for (const exception of exceptions) {
    const master = masters.get(exception.uid)
    // An edited occurrence whose series isn't in the feed stands on its own.
    if (master) master.relateException(exception)
    else masters.set(`${exception.uid}#${exception.recurrenceId?.toString() ?? ""}`, exception)
  }

  const events: Array<AgendaEvent> = []
  for (const master of masters.values()) {
    for (const occurrence of occurrencesIn(master, window)) {
      const component = occurrence.item.component
      if ((textOf(component, "status") ?? "").toUpperCase() === "CANCELLED") continue
      if (declinedBy(component, me)) continue
      const allDay = occurrence.start.isDate
      events.push({
        calendar: calendar.name,
        color: calendar.color,
        title: textOf(component, "summary") ?? "(No title)",
        allDay,
        start: allDay ? dateKey(occurrence.start) : occurrence.start.toJSDate().toISOString(),
        end: allDay ? dateKey(occurrence.end) : occurrence.end.toJSDate().toISOString(),
        location: textOf(component, "location"),
        meeting: meetingLink(component),
        url: dayUrl(occurrence.start),
      })
    }
  }
  return events
}
