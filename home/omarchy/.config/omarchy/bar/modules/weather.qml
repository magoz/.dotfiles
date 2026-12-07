import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Ui

// Omarchy's weather pill (omarchy.weather) with the temperature beside the
// icon, and sunrise, sunset and daylight under the popup's stats. Mounts
// Omarchy's own panel, so fetching, the popup and the clicks stay Omarchy's;
// this copy of its BarWidget.qml adds the label and the sun row (see sunRow
// below).
BarWidget {
  id: root
  moduleName: "weather"

  readonly property var panel: panelLoader.item
  readonly property string temperature: panel && panel.reportTempNum !== "" ? panel.reportTempNum + "°" : ""

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
  }

  function refresh() {
    if (panel && panel.refresh) panel.refresh()
    fetchSun()
  }

  function togglePanel() {
    if (panel && panel.toggle) panel.toggle()
  }

  readonly property bool opened: panel ? panel.opened === true : false

  function open() {
    if (panel && panel.openFromHotkey) panel.openFromHotkey()
  }

  function close() {
    if (panel && panel.close) panel.close()
  }

  readonly property bool popoutSwitchClosing: panel ? panel.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panel) panel.closeForPopoutSwitch()
  }

  visible: panel && panel.label !== ""
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()

  Loader {
    id: panelLoader
    active: true
    source: "file:///usr/share/omarchy/shell/plugins/panels/weather/Panel.qml"
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.panel ? root.panel.label : ""
    labelText: root.temperature
    slotSize: Style.bar.statusSlot
    tooltipText: ""

    onPressed: function(b) {
      if (!root.bar) return
      if (b === Qt.RightButton) root.bar.run("omarchy-notification-send \"$(omarchy-weather-status)\"")
      else if (b === Qt.MiddleButton) root.refresh()
      else root.togglePanel()
    }
  }

  // ---- Sunrise, sunset and daylight for the panel's location, from
  //      Open-Meteo (the same service and coordinates as Omarchy's forecast),
  //      in the location's own time.
  property var sun: null
  property string sunFetchedFor: ""

  readonly property string sunQuery: {
    var place = panel ? panel.locationState : null
    if (!place) return ""
    var lat = parseFloat(String(place.latitude))
    var lon = parseFloat(String(place.longitude))
    return isNaN(lat) || isNaN(lon) ? "" : lat.toFixed(3) + "," + lon.toFixed(3)
  }

  function today() {
    var d = new Date()
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate()
  }

  function fetchSun() {
    if (sunQuery === "" || sunProc.running) return
    var parts = sunQuery.split(",")
    sunProc.command = ["curl", "-fsS", "--max-time", "8", "-A", "omarchy-shell (+https://github.com/omacom/omarchy)",
      "https://api.open-meteo.com/v1/forecast?latitude=" + parts[0] + "&longitude=" + parts[1]
        + "&daily=sunrise,sunset,daylight_duration&forecast_days=1&timezone=auto"]
    sunFetchedFor = sunQuery + "@" + today()
    sunProc.running = true
  }

  // "2026-12-07T08:24" -> "08:24"; seconds -> "6h 37m".
  function parseSun(text) {
    try {
      var daily = JSON.parse(text).daily
      var hours = Math.floor(daily.daylight_duration[0] / 3600)
      var minutes = Math.round((daily.daylight_duration[0] % 3600) / 60)
      return {
        sunrise: String(daily.sunrise[0]).slice(11, 16),
        sunset: String(daily.sunset[0]).slice(11, 16),
        daylight: hours + "h " + minutes + "m"
      }
    } catch (e) {
      return null
    }
  }

  onSunQueryChanged: fetchSun()

  Process {
    id: sunProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var parsed = root.parseSun(String(text || ""))
        if (parsed) root.sun = parsed
        else root.sunFetchedFor = ""
      }
    }
  }

  // ---- The sun row goes under Omarchy's FEELS / WIND / HUMID stats, each
  //      value in the column of the stat above it. Omarchy builds the popup's
  //      content on first open, and may rebuild it, so the row is re-added
  //      whenever the popup opens without it. Omarchy's ids aren't reachable
  //      from here, so the stats row is found by its "Feels" label; if Omarchy
  //      reshapes the popup this finds nothing and there is simply no sun row.
  property Item sunRowItem: null

  function findText(item, text, depth) {
    if (!item || depth > 12) return null
    if (item.text === text && item.parent) return item
    var children = item.children || []
    for (var i = 0; i < children.length; i++) {
      var found = findText(children[i], text, depth + 1)
      if (found) return found
    }
    return null
  }

  function statsRow() {
    if (!panel || !panel.data) return null
    for (var i = 0; i < panel.data.length; i++) {
      var content = panel.data[i] ? panel.data[i].loadedContent : null
      var label = content ? findText(content, I18n.t("weather.feels"), 0) : null
      // label › its stat column › the stats row, which has a column per stat.
      var row = label && label.parent ? label.parent.parent : null
      if (row && row.parent && row.children.length >= 3) return row
    }
    return null
  }

  function addSunRow() {
    var stats = statsRow()
    if (!stats || (sunRowItem && sunRowItem.parent === stats.parent)) return
    sunRowItem = sunRowComponent.createObject(stats.parent, { stats: stats })
  }

  onOpenedChanged: {
    if (!opened) return
    if (sunFetchedFor !== sunQuery + "@" + today()) fetchSun()
    Qt.callLater(addSunRow)
    sunRowRetry.restart()
  }

  // The content loads a frame or two after the panel says it is open.
  Timer {
    id: sunRowRetry
    interval: 150
    onTriggered: root.addSunRow()
  }

  Component {
    id: sunRowComponent

    Item {
      id: sunRow
      property Item stats: null
      visible: !!root.sun && !!stats && stats.visible
      width: stats ? stats.width : 0
      height: visible ? sunStat.implicitHeight : 0

      Repeater {
        model: root.sun ? [
          { label: "SUNRISE", value: root.sun.sunrise },
          { label: "SUNSET", value: root.sun.sunset },
          { label: "DAYLIGHT", value: root.sun.daylight }
        ] : []

        Column {
          id: sunStat
          required property var modelData
          required property int index
          // Under the stat above: same left edge, same label and value styles.
          x: sunRow.stats && sunRow.stats.children[index] ? sunRow.stats.children[index].x : 0
          spacing: Style.space(5)

          Text {
            textFormat: Text.PlainText
            text: sunStat.modelData.label
            color: root.bar ? Qt.darker(root.bar.foreground, 1.5) : "grey"
            font.family: root.bar ? root.bar.fontFamily : Style.font.family
            font.pixelSize: Style.font.bodySmall
            font.letterSpacing: 1
          }

          Text {
            textFormat: Text.PlainText
            text: sunStat.modelData.value
            color: root.bar ? root.bar.foreground : "white"
            font.family: root.bar ? root.bar.fontFamily : Style.font.family
            font.pixelSize: Style.font.title
          }
        }
      }
    }
  }
}
