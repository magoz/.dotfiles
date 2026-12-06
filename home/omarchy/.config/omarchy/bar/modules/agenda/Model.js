// Pure event math for the agenda panel: which days an event covers, what the
// month grid dots, what the list shows and how its times read. Qt-free so it
// runs under bun (test in ~/.local/share/agenda/test/model.test.ts).
//
// Events come from ~/.cache/agenda/events.json (written by `agenda sync`):
// all-day events carry local dates ("2026-12-24", exclusive end), timed
// events UTC instants.

var MAX_DOTS = 3
var MAX_SPAN_DAYS = 62
var DAY_MS = 86400000

function pad2(value) {
  var n = Number(value)
  return (n < 10 ? "0" : "") + n
}

// Same "yyyy-MM-dd" key as Omarchy's clock grid.
function dayKey(date) {
  return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate())
}

function dateFromKey(key) {
  var parts = String(key).split("-")
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12)
}

function addDays(key, days) {
  var date = dateFromKey(key)
  date.setDate(date.getDate() + days)
  return dayKey(date)
}

// The agenda file, or null when it is missing or not one.
function parseFile(text) {
  if (!text) return null
  try {
    var file = JSON.parse(text)
    if (!file || file.version !== 1 || !Array.isArray(file.events) || !Array.isArray(file.calendars)) return null
    return file
  } catch (e) {
    return null
  }
}

// Local start and end instants in ms; an all-day event spans whole local days.
function startMs(event) {
  return event.allDay ? dateFromKey(event.start).setHours(0, 0, 0, 0) : Date.parse(event.start)
}

function endMs(event) {
  if (event.allDay) {
    var end = dateFromKey(event.end).setHours(0, 0, 0, 0)
    return end > startMs(event) ? end : startMs(event) + DAY_MS
  }
  var timedEnd = Date.parse(event.end)
  return timedEnd > startMs(event) ? timedEnd : startMs(event)
}

// Every local day the event touches; an event ending at midnight stays off
// the next day.
function daysOf(event) {
  var days = []
  var start = new Date(startMs(event))
  var lastMs = Math.max(startMs(event), endMs(event) - 1)
  var key = dayKey(start)
  var last = dayKey(new Date(lastMs))
  for (var i = 0; i < MAX_SPAN_DAYS; i++) {
    days.push(key)
    if (key === last) break
    key = addDays(key, 1)
  }
  return days
}

function compareEvents(a, b) {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
  return startMs(a) - startMs(b) || endMs(a) - endMs(b) || String(a.title).localeCompare(String(b.title))
}

// { byDay: { key: [events] }, dots: { key: [colors] } }
function buildIndex(events) {
  var byDay = {}
  var dots = {}
  for (var i = 0; i < events.length; i++) {
    var event = events[i]
    var days = daysOf(event)
    for (var d = 0; d < days.length; d++) {
      var key = days[d]
      if (!byDay[key]) byDay[key] = []
      byDay[key].push(event)
    }
  }
  for (var day in byDay) {
    byDay[day].sort(compareEvents)
    var colors = []
    for (var j = 0; j < byDay[day].length && colors.length < MAX_DOTS; j++) {
      var color = byDay[day][j].color
      if (colors.indexOf(color) < 0) colors.push(color)
    }
    dots[day] = colors
  }
  return { byDay: byDay, dots: dots }
}

// The selected day, then the days after it that have events, up to `span`
// days out and `maxEvents` rows in all. The selected day always shows, empty
// or not.
function agendaDays(index, fromKey, span, maxEvents) {
  var out = []
  var rows = 0
  for (var i = 0; i < span; i++) {
    var key = addDays(fromKey, i)
    var events = index.byDay[key] || []
    if (i > 0 && events.length === 0) continue
    if (i > 0 && rows >= maxEvents) break
    out.push({ key: key, events: events })
    rows += events.length
  }
  return out
}

var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// "Today", "Tomorrow", "Yesterday", else "Wednesday"; the date goes beside it.
function dayName(key, todayKey) {
  if (key === todayKey) return "Today"
  if (key === addDays(todayKey, 1)) return "Tomorrow"
  if (key === addDays(todayKey, -1)) return "Yesterday"
  return WEEKDAYS[dateFromKey(key).getDay()]
}

function dayDate(key) {
  var date = dateFromKey(key)
  return WEEKDAYS[date.getDay()].slice(0, 3) + " " + date.getDate() + " " + MONTHS[date.getMonth()]
}

function clock(ms) {
  var date = new Date(ms)
  return pad2(date.getHours()) + ":" + pad2(date.getMinutes())
}

// "09:00 – 09:30", "All day", and for timed events running across midnight
// "From 22:00" / "Until 02:00" / "All day" on the days in between.
function timeLabel(event, key) {
  if (event.allDay) return "All day"
  var dayStart = dateFromKey(key).setHours(0, 0, 0, 0)
  var dayEnd = dateFromKey(addDays(key, 1)).setHours(0, 0, 0, 0)
  var starts = startMs(event) >= dayStart
  var ends = endMs(event) <= dayEnd
  if (starts && ends) return startMs(event) === endMs(event) ? clock(startMs(event)) : clock(startMs(event)) + " – " + clock(endMs(event))
  if (starts) return "From " + clock(startMs(event))
  if (ends) return "Until " + clock(endMs(event))
  return "All day"
}

function isPast(event, nowMs) {
  return endMs(event) <= nowMs
}

function isNow(event, nowMs) {
  return !event.allDay && startMs(event) <= nowMs && nowMs < endMs(event)
}

// What the panel says when the file can't show events, or "" when all is well.
function problem(file) {
  if (file === null) return "No calendars yet: add them to ~/.config/agenda/calendars.json"
  if (file.error) return file.error
  var failed = file.calendars.filter(function(c) { return !c.ok })
  if (failed.length === 0) return ""
  return failed.map(function(c) { return c.name + ": " + c.error }).join(" · ")
}

// Minutes since the file was written, for deciding to sync on open.
function ageMinutes(file, nowMs) {
  if (file === null || !file.generatedAt) return Infinity
  return (nowMs - Date.parse(file.generatedAt)) / 60000
}

if (typeof module !== "undefined") {
  module.exports = {
    dayKey: dayKey,
    addDays: addDays,
    parseFile: parseFile,
    daysOf: daysOf,
    buildIndex: buildIndex,
    agendaDays: agendaDays,
    dayName: dayName,
    dayDate: dayDate,
    timeLabel: timeLabel,
    isPast: isPast,
    isNow: isNow,
    problem: problem,
    ageMinutes: ageMinutes
  }
}
