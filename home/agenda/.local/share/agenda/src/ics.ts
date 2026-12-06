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
  // The event in Google Calendar, or its day when the event has no Google id.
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

// The calendar id is the path segment after /ical/ in a Google iCal link.
export const googleCalendarId = (url: string): string | null => {
  const match = /^https:\/\/calendar\.google\.com\/calendar\/ical\/([^/]+)\//.exec(url)
  if (!match || match[1] === undefined) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

// A calendar named after a person's address belongs to that Google account.
const accountFor = (calendar: CalendarConfig, calendarId: string | null): string | null => {
  if (calendar.account !== null) return calendar.account
  if (calendarId !== null && /^[^@\s]+@[^@\s]+$/.test(calendarId) && !calendarId.endsWith(".calendar.google.com"))
    return calendarId
  return null
}

const withAccount = (url: string, account: string | null): string =>
  account === null ? url : `${url}${url.includes("?") ? "&" : "?"}authuser=${encodeURIComponent(account)}`

// Google's event link: base64 of "<event id> <calendar id>", where a recurring
// event's occurrence id carries its original start ("_20261207T090000Z", or
// "_20261207" all day).
const googleEventUrl = (uid: string, recurrenceId: ICAL.Time | null, calendarId: string): string | null => {
  const google = /^(.+)@google\.com$/.exec(uid)
  if (!google || google[1] === undefined) return null
  let eventId = google[1]
  if (recurrenceId !== null) {
    if (recurrenceId.isDate) eventId += `_${dateKey(recurrenceId).replaceAll("-", "")}`
    else {
      const utc = recurrenceId.toJSDate()
      eventId += `_${pad(utc.getUTCFullYear(), 4)}${pad(utc.getUTCMonth() + 1)}${pad(utc.getUTCDate())}T${pad(utc.getUTCHours())}${pad(utc.getUTCMinutes())}${pad(utc.getUTCSeconds())}Z`
    }
  }
  const eid = Buffer.from(`${eventId} ${calendarId}`).toString("base64").replace(/=+$/, "")
  return `https://calendar.google.com/calendar/event?eid=${eid}`
}

const dayUrl = (start: ICAL.Time): string => {
  const local = start.isDate ? start : ICAL.Time.fromJSDate(start.toJSDate(), false)
  return `https://calendar.google.com/calendar/r/day/${local.year}/${local.month}/${local.day}`
}

type Occurrence = { readonly item: ICAL.Event; readonly start: ICAL.Time; readonly end: ICAL.Time; readonly recurrenceId: ICAL.Time | null }

const occurrencesIn = (event: ICAL.Event, window: Window): ReadonlyArray<Occurrence> => {
  const windowStart = ICAL.Time.fromJSDate(window.start, true)
  const windowEnd = ICAL.Time.fromJSDate(window.end, true)
  const overlaps = (start: ICAL.Time, end: ICAL.Time): boolean =>
    start.toJSDate() < window.end && end.toJSDate() > window.start

  if (!event.isRecurring()) {
    const end = event.endDate ?? event.startDate
    return overlaps(event.startDate, end) ? [{ item: event, start: event.startDate, end, recurrenceId: null }] : []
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
      found.push({ item: details.item, start: details.startDate, end: details.endDate, recurrenceId: details.recurrenceId })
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

  const calendarId = googleCalendarId(calendar.url)
  const account = accountFor(calendar, calendarId)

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
      const eventUrl =
        calendarId === null
          ? null
          : googleEventUrl(occurrence.item.uid, occurrence.recurrenceId ?? occurrence.item.recurrenceId ?? null, calendarId)
      events.push({
        calendar: calendar.name,
        color: calendar.color,
        title: textOf(component, "summary") ?? "(No title)",
        allDay,
        start: allDay ? dateKey(occurrence.start) : occurrence.start.toJSDate().toISOString(),
        end: allDay ? dateKey(occurrence.end) : occurrence.end.toJSDate().toISOString(),
        location: textOf(component, "location"),
        meeting: meetingLink(component),
        url: withAccount(eventUrl ?? dayUrl(occurrence.start), account),
      })
    }
  }
  return events
}
