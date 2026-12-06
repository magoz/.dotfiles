// ~/.config/agenda/calendars.json: the calendars to read. It holds secret iCal
// links (anyone with one can read that calendar), so it lives only on the
// machine, mode 600, never in git.
//
// {
//   "emails": ["me@example.com"],          // optional: whose declines hide events
//   "calendars": [
//     { "name": "Personal", "url": "https://calendar.google.com/calendar/ical/…/basic.ics",
//       "color": "#7aa2f7",                 // optional, else from the palette
//       "account": "me@example.com" }       // optional: Google account that opens its events
//   ]
// }

export type CalendarConfig = {
  readonly name: string
  readonly url: string
  readonly color: string
  readonly account: string | null
}

export type Config = {
  readonly emails: ReadonlyArray<string>
  readonly calendars: ReadonlyArray<CalendarConfig>
}

// Tokyo Night accents, the default Omarchy theme's.
export const PALETTE = ["#7aa2f7", "#9ece6a", "#e0af68", "#f7768e", "#bb9af7", "#7dcfff", "#ff9e64"] as const

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export class ConfigError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const optionalString = (record: Record<string, unknown>, key: string, where: string): string | null => {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== "string") throw new ConfigError(`${where}.${key} must be a string`)
  const trimmed = value.trim()
  return trimmed === "" ? null : trimmed
}

const parseCalendar = (value: unknown, index: number): CalendarConfig => {
  const where = `calendars[${index}]`
  if (!isRecord(value)) throw new ConfigError(`${where} must be an object`)
  const name = optionalString(value, "name", where)
  const url = optionalString(value, "url", where)
  if (name === null) throw new ConfigError(`${where}.name is required`)
  if (url === null || !/^https:\/\//.test(url)) throw new ConfigError(`${where}.url must be an https link`)
  const color = optionalString(value, "color", where)
  if (color !== null && !HEX_COLOR.test(color)) throw new ConfigError(`${where}.color must look like #7aa2f7`)
  return {
    name,
    url,
    color: color ?? PALETTE[index % PALETTE.length] ?? PALETTE[0],
    account: optionalString(value, "account", where),
  }
}

export const parseConfig = (value: unknown): Config => {
  if (!isRecord(value)) throw new ConfigError("the file must hold an object with a calendars list")
  const calendars = value["calendars"]
  if (!Array.isArray(calendars)) throw new ConfigError("calendars must be a list")
  const parsed = calendars.map(parseCalendar)
  const names = new Set<string>()
  for (const calendar of parsed) {
    if (names.has(calendar.name)) throw new ConfigError(`calendar name "${calendar.name}" is used twice`)
    names.add(calendar.name)
  }
  const emails = value["emails"] ?? []
  if (!Array.isArray(emails) || !emails.every((email): email is string => typeof email === "string"))
    throw new ConfigError("emails must be a list of strings")
  return { emails: emails.map((email) => email.trim().toLowerCase()).filter((email) => email !== ""), calendars: parsed }
}
