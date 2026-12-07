import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model
import "file:///usr/share/omarchy/shell/plugins/panels/clock" as OmarchyClock
import "file:///usr/share/omarchy/shell/plugins/panels/clock/Model.js" as ClockModel
import "file:///usr/share/omarchy/shell/plugins/panels/elsewhen/Model.js" as WorldModel

// The agenda popup, iStat Menus style: a month grid with a dot per calendar
// that has events that day, the events from the selected day on, and world
// clocks. Events come from ~/.cache/agenda/events.json (`agenda sync`, run by
// agenda.timer and on opening when the file is stale). The grid math is
// Omarchy's clock model and the clocks Omarchy's elsewhen model, so both read
// as the stock panels do.
Panel {
  id: root
  moduleName: "agenda"
  ipcTarget: "agenda"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  readonly property color fg: bar ? bar.foreground : Commons.Color.foreground
  readonly property color dim: Qt.darker(fg, 1.5)
  readonly property color faint: Qt.darker(fg, 2.2)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family

  // ---- Time.
  property real nowMs: Date.now()
  property date today: new Date()
  readonly property string todayKey: Model.dayKey(today)
  property string selectedKey: todayKey
  property int viewYear: today.getFullYear()
  property int viewMonth: today.getMonth()
  property real wheelAccumulator: 0

  readonly property var labelLocale: Qt.locale(Commons.I18n.formatLocale)
  readonly property int weekStart: ClockModel.normalizedWeekStart(setting("weekStartDay", null), labelLocale.firstDayOfWeek)
  readonly property var weekdays: ClockModel.weekdayOrder(weekStart)
  readonly property var weeks: ClockModel.monthGrid(viewYear, viewMonth, weekStart, todayKey)
  readonly property string monthLabel: labelLocale.standaloneMonthName(viewMonth, Locale.LongFormat).toUpperCase() + " " + viewYear

  // ---- Events.
  readonly property var file: Model.parseFile(agendaFile.text)
  readonly property var index: Model.buildIndex(file ? file.events : [])
  readonly property var days: Model.agendaDays(index, selectedKey, 7, 12)
  readonly property string problem: Model.problem(file)

  // ---- World clocks.
  readonly property var zones: WorldModel.parseCities(setting("cities", null), "")
  property var probe: ({})
  readonly property var clockRows: WorldModel.rows(zones, probe, nowMs, -(new Date(nowMs).getTimezoneOffset()), true, null)

  readonly property int cellWidth: Style.space(46)
  readonly property int cellHeight: Style.space(36)
  readonly property int cellSpacing: Style.space(2)
  readonly property int weekColumnWidth: Style.space(28)
  readonly property int gridWidth: weekColumnWidth + 7 * cellWidth + 7 * cellSpacing

  function open() {
    refresh()
    root.controller.show()
  }

  function close() {
    root.controller.hide()
  }

  function toggle() {
    if (root.opened) root.close()
    else root.open()
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  // Opening shows today and fresh data: a file older than a sync interval
  // means the timer missed a beat (asleep, offline), so ask for one now.
  function refresh() {
    tick()
    goToToday()
    probeClocks()
    if (Model.ageMinutes(root.file, root.nowMs) > 5)
      Quickshell.execDetached(["systemctl", "--user", "start", "--no-block", "agenda.service"])
  }

  function resync() {
    clock.resync()
  }

  function tick() {
    root.nowMs = Date.now()
    var now = new Date(root.nowMs)
    if (Model.dayKey(now) === root.todayKey) return
    var followToday = root.selectedKey === root.todayKey
    root.today = now
    if (followToday) root.goToToday()
  }

  function goToToday() {
    selectDay(root.todayKey)
  }

  function selectDay(key) {
    root.selectedKey = key
    var parts = key.split("-")
    root.viewYear = Number(parts[0])
    root.viewMonth = Number(parts[1]) - 1
  }

  function moveDays(delta) {
    selectDay(Model.addDays(root.selectedKey, delta))
  }

  function moveMonth(delta) {
    var next = ClockModel.stepMonth(viewYear, viewMonth, delta)
    root.viewYear = next.year
    root.viewMonth = next.month
  }

  function openUrl(url) {
    if (!url) return
    Util.execArgv(["omarchy-launch-browser", url])
    root.close()
  }

  function probeClocks() {
    if (root.zones.length === 0 || probeProc.running) return
    probeProc.command = WorldModel.probeCommand(root.zones.map(function(z) { return z.id }), false)
    probeProc.running = true
  }

  function phaseGlyph(phase) {
    if (phase === "night") return "󰖔"
    if (phase === "dawn") return "󰖜"
    if (phase === "dusk") return "󰖛"
    return "󰖙"
  }

  WatchedFile {
    id: agendaFile
    path: Quickshell.env("HOME") + "/.cache/agenda/events.json"
  }

  OmarchyClock.WallClock {
    id: clock
    onDateChanged: root.tick()
  }

  // Offsets change with daylight saving; an hourly probe keeps them right.
  Timer {
    interval: 3600000
    running: true
    repeat: true
    onTriggered: root.probeClocks()
  }

  Process {
    id: probeProc
    stdout: StdioCollector {
      onStreamFinished: root.probe = WorldModel.parseProbe(text)
    }
  }

  Component.onCompleted: probeClocks()
  onZonesChanged: probeClocks()

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    centerOnBar: false
    focusTarget: panel.loadedContent
    // The card's width takes its padding and border too, not only the grid's.
    contentWidth: panel.fittedContentWidth(root.gridWidth + panel.padding * 2 + Style.space(12))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight)

    content: PanelKeyCatcher {
      implicitHeight: column.implicitHeight
      anchors.fill: parent
      onMoveRequested: function(dx, dy) { root.moveDays(dx + dy * 7) }
      onActivateRequested: root.goToToday()
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onTextKey: function(t) {
        if (t === "[") root.moveMonth(-1)
        else if (t === "]") root.moveMonth(1)
        else if (t === "t" || t === "T") root.goToToday()
      }

      Flickable {
        id: scroll
        anchors.fill: parent
        contentWidth: column.width
        contentHeight: column.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height

        Column {
          id: column
          width: Math.max(scroll.width, root.gridWidth)
          spacing: Style.space(10)

          // ---- Month: title with steppers, then the grid.
          Item {
            width: parent.width
            height: Style.space(26)

            PanelActionButton {
              anchors.left: parent.left
              anchors.leftMargin: -Style.space(8)
              anchors.verticalCenter: parent.verticalCenter
              iconText: "󰅁"
              tooltipText: "Previous month"
              foreground: root.fg
              fontFamily: root.fontFamily
              onClicked: root.moveMonth(-1)
            }

            Text {
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: root.monthLabel
              color: monthMouse.containsMouse ? Style.hoverStateColor(root.fg, Commons.Color.accent) : root.fg
              font.family: root.fontFamily
              font.pixelSize: Style.font.body
              font.letterSpacing: 1
              font.bold: true

              MouseArea {
                id: monthMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.goToToday()
              }
            }

            PanelActionButton {
              anchors.right: parent.right
              anchors.rightMargin: -Style.space(8)
              anchors.verticalCenter: parent.verticalCenter
              iconText: "󰅂"
              tooltipText: "Next month"
              foreground: root.fg
              fontFamily: root.fontFamily
              onClicked: root.moveMonth(1)
            }
          }

          Column {
            id: grid
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: Style.space(2)

            WheelHandler {
              onWheel: function(event) {
                var wheel = Util.wheelSteps(root.wheelAccumulator, event.angleDelta.y)
                root.wheelAccumulator = wheel.remainder
                if (wheel.steps !== 0) root.moveMonth(-wheel.steps)
              }
            }

            Row {
              spacing: root.cellSpacing

              Item { width: root.weekColumnWidth; height: Style.space(16) }

              Repeater {
                model: root.weekdays

                Text {
                  required property var modelData
                  width: root.cellWidth
                  height: Style.space(16)
                  horizontalAlignment: Text.AlignHCenter
                  verticalAlignment: Text.AlignVCenter
                  textFormat: Text.PlainText
                  text: String(root.labelLocale.dayName(modelData, Locale.ShortFormat)).toUpperCase()
                  color: root.dim
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.letterSpacing: 1
                  font.bold: true
                }
              }
            }

            Repeater {
              model: root.weeks

              Row {
                required property var modelData
                spacing: root.cellSpacing

                Text {
                  width: root.weekColumnWidth
                  height: root.cellHeight
                  horizontalAlignment: Text.AlignHCenter
                  verticalAlignment: Text.AlignVCenter
                  textFormat: Text.PlainText
                  text: modelData.week
                  color: root.faint
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                }

                Repeater {
                  model: modelData.days

                  Rectangle {
                    id: cell
                    required property var modelData
                    readonly property bool selected: modelData.key === root.selectedKey
                    readonly property var dots: root.index.dots[modelData.key] || []

                    width: root.cellWidth
                    height: root.cellHeight
                    radius: Style.cornerRadius
                    color: selected
                      ? Qt.rgba(root.fg.r, root.fg.g, root.fg.b, 0.12)
                      : (cellMouse.containsMouse ? Style.hoverFillFor(root.fg, Commons.Color.accent) : "transparent")
                    border.width: modelData.today ? Style.spacing.hairline : 0
                    border.color: Style.normalBorderFor(root.fg, Commons.Color.accent)

                    Text {
                      anchors.horizontalCenter: parent.horizontalCenter
                      anchors.verticalCenter: parent.verticalCenter
                      anchors.verticalCenterOffset: -Style.space(4)
                      textFormat: Text.PlainText
                      text: cell.modelData.day
                      color: cell.modelData.inMonth
                        ? (cell.modelData.weekend ? Qt.darker(root.fg, 1.45) : root.fg)
                        : root.faint
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.body
                      font.bold: cell.modelData.today
                    }

                    Row {
                      anchors.horizontalCenter: parent.horizontalCenter
                      anchors.bottom: parent.bottom
                      anchors.bottomMargin: Style.space(5)
                      spacing: Style.space(3)
                      opacity: cell.modelData.inMonth ? 1 : 0.45

                      Repeater {
                        model: cell.dots

                        Rectangle {
                          required property var modelData
                          width: Style.space(5)
                          height: width
                          radius: width / 2
                          color: modelData
                        }
                      }
                    }

                    MouseArea {
                      id: cellMouse
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: root.selectDay(cell.modelData.key)
                    }
                  }
                }
              }
            }
          }

          PanelSeparator { foreground: root.fg }

          // ---- Events from the selected day on.
          Column {
            width: parent.width
            spacing: Style.space(10)

            Repeater {
              model: root.days

              Column {
                id: dayBlock
                required property var modelData
                width: parent.width
                spacing: Style.space(2)

                Row {
                  spacing: Style.space(8)

                  PanelSectionHeader {
                    id: dayHeading
                    text: Model.dayName(dayBlock.modelData.key, root.todayKey).toUpperCase()
                    foreground: root.fg
                    fontFamily: root.fontFamily
                    font.letterSpacing: 1
                  }

                  Text {
                    anchors.baseline: dayHeading.baseline
                    textFormat: Text.PlainText
                    text: Model.dayDate(dayBlock.modelData.key)
                    color: root.faint
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                  }
                }

                Text {
                  visible: dayBlock.modelData.events.length === 0
                  leftPadding: Style.space(10)
                  topPadding: Style.space(4)
                  textFormat: Text.PlainText
                  text: "No events"
                  color: root.faint
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.bodySmall
                }

                Repeater {
                  model: dayBlock.modelData.events

                  Rectangle {
                    id: row
                    required property var modelData
                    readonly property bool past: Model.isPast(modelData, root.nowMs)
                    readonly property bool now: Model.isNow(modelData, root.nowMs)

                    width: parent.width
                    height: Style.space(30)
                    radius: Style.cornerRadius
                    color: rowMouse.containsMouse ? Style.hoverFillFor(root.fg, Commons.Color.accent) : "transparent"
                    opacity: past ? 0.5 : 1

                    MouseArea {
                      id: rowMouse
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: root.openUrl(row.modelData.url)
                    }

                    Rectangle {
                      id: swatch
                      x: Style.space(8)
                      anchors.verticalCenter: parent.verticalCenter
                      width: Style.space(3)
                      height: parent.height - Style.space(10)
                      radius: width / 2
                      color: row.modelData.color
                    }

                    Text {
                      id: timeText
                      anchors.left: swatch.right
                      anchors.leftMargin: Style.space(10)
                      anchors.verticalCenter: parent.verticalCenter
                      width: Style.space(104)
                      textFormat: Text.PlainText
                      text: Model.timeLabel(row.modelData, dayBlock.modelData.key)
                      color: row.now ? Style.selectedStateColor(root.fg, Commons.Color.accent) : root.dim
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.bodySmall
                    }

                    Text {
                      anchors.left: timeText.right
                      anchors.right: join.visible ? join.left : parent.right
                      anchors.rightMargin: Style.space(8)
                      anchors.verticalCenter: parent.verticalCenter
                      textFormat: Text.PlainText
                      text: row.modelData.title
                      elide: Text.ElideRight
                      color: row.now ? Style.selectedStateColor(root.fg, Commons.Color.accent) : root.fg
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.body
                      font.bold: row.now
                    }

                    Rectangle {
                      id: join
                      visible: !!row.modelData.meeting && !row.past
                      anchors.right: parent.right
                      anchors.rightMargin: Style.space(6)
                      anchors.verticalCenter: parent.verticalCenter
                      width: joinText.implicitWidth + Style.space(16)
                      height: Style.space(20)
                      radius: Style.cornerRadius
                      color: joinMouse.containsMouse
                        ? Style.selectedStateColor(root.fg, Commons.Color.accent)
                        : Qt.rgba(root.fg.r, root.fg.g, root.fg.b, 0.12)

                      Text {
                        id: joinText
                        anchors.centerIn: parent
                        textFormat: Text.PlainText
                        text: "Join"
                        color: joinMouse.containsMouse ? Commons.Color.background : root.fg
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        font.bold: true
                      }

                      MouseArea {
                        id: joinMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: root.openUrl(row.modelData.meeting)
                      }
                    }
                  }
                }
              }
            }

            Text {
              visible: root.problem !== ""
              width: parent.width
              wrapMode: Text.Wrap
              textFormat: Text.PlainText
              text: root.problem
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }
          }

          PanelSeparator {
            visible: root.clockRows.length > 0
            foreground: root.fg
          }

          // ---- World clocks.
          Column {
            visible: root.clockRows.length > 0
            width: parent.width
            spacing: Style.space(2)

            Repeater {
              model: root.clockRows

              Item {
                id: clockRow
                required property var modelData
                width: parent.width
                height: Style.space(26)

                Text {
                  id: phase
                  x: Style.space(6)
                  width: Style.space(22)
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: clockRow.modelData.ready ? root.phaseGlyph(clockRow.modelData.phase) : ""
                  color: clockRow.modelData.lit ? root.fg : root.dim
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.icon
                }

                Text {
                  id: city
                  anchors.left: phase.right
                  anchors.leftMargin: Style.space(6)
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: clockRow.modelData.label
                  color: root.fg
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                }

                Text {
                  anchors.left: city.right
                  anchors.leftMargin: Style.space(10)
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: clockRow.modelData.ready
                    ? [clockRow.modelData.dayLabel, clockRow.modelData.relative].filter(function(s) { return s !== "" }).join(" · ")
                    : ""
                  color: root.faint
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                }

                Text {
                  anchors.right: parent.right
                  anchors.rightMargin: Style.space(8)
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: clockRow.modelData.ready ? clockRow.modelData.time : "–"
                  color: root.fg
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.subtitle
                  font.bold: true
                }
              }
            }
          }
        }
      }
    }
  }
}
