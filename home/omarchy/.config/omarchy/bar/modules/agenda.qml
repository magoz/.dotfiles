import QtQuick
import qs.Commons
import qs.Ui
import "file:///usr/share/omarchy/shell/plugins/panels/clock" as OmarchyClock
import "file:///usr/share/omarchy/shell/plugins/panels/clock/Model.js" as ClockModel

// The clock in the bar, opening an iStat-style panel: month grid, the
// calendars' upcoming events (from `agenda sync`) and world clocks. Replaces
// omarchy.clock and omarchy.elsewhen. The label is Omarchy's clock widget's
// (same `format` / `formatAlt` settings, right click cycles them); the panel
// is agenda/Panel.qml. Settings in its shell.json entry: format, formatAlt,
// weekStartDay, cities (as omarchy.elsewhen's).
BarWidget {
  id: root
  moduleName: "agenda"

  property date displayDate: clock.date

  readonly property string configuredFormat: setting("format", "HH:mm MMM d, ddd")
  readonly property string configuredAltFormat: setting("formatAlt", "d MMMM 'W'ww yyyy")
  readonly property var formatRing: ClockModel.clockFormatRing(configuredFormat, configuredAltFormat, ClockModel.clockFormats(false))
  readonly property bool showsSeconds: ClockModel.clockNeedsSeconds(configuredFormat)
  readonly property string displayText: formatted(displayDate)
  readonly property var formatLocale: Qt.locale(I18n.formatLocale)

  function formatted(date) {
    var week = ClockModel.isoWeekLiteral(date.getFullYear(), date.getMonth(), date.getDate())
    return date.toLocaleString(root.formatLocale, configuredFormat.replace(/ww/g, week))
  }

  // Writes the entry back whole: a custom module's entry has to keep its type.
  function persistSettings(values) {
    var entry = { id: root.moduleName, type: "qml" }
    for (var key in root.settings) if (key !== "id" && key !== "type") entry[key] = root.settings[key]
    for (var changed in values) entry[changed] = values[changed]
    root.settings = entry
    if (root.bar && root.bar.shell && typeof root.bar.shell.updateEntryInline === "function")
      root.bar.shell.updateEntryInline(root.moduleName, entry)
  }

  function cycleFormat() {
    var next = ClockModel.nextClockFormat(formatRing, configuredFormat)
    if (next !== "" && next !== configuredFormat) persistSettings({ format: next })
  }

  function resync() {
    clock.resync()
    if (panelLoader.item) panelLoader.item.resync()
  }

  readonly property var panel: panelLoader.item
  readonly property bool opened: panel ? panel.opened === true : false
  readonly property bool popoutSwitchClosing: panel ? panel.popoutSwitchClosing === true : false
  readonly property real openPanelIndicatorWidth: button.labelWidth
  readonly property real openPanelIndicatorHeight: Math.max(Style.space(10), Math.round(Style.bar.iconSlot * 0.55))

  function open() { if (panel) panel.open() }
  function close() { if (panel) panel.close() }
  function togglePanel() { if (panel) panel.toggle() }
  function closeForPopoutSwitch() { if (panel) panel.closeForPopoutSwitch() }

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    target.bar = root.bar
    target.settings = root.settings
    target.anchorItem = button
    target.hostWidget = root
  }

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()

  OmarchyClock.WallClock {
    id: clock
    step: root.showsSeconds ? 1000 : 60000
    onDateChanged: root.displayDate = date
  }

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("agenda/Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  // omarchy-shell agenda toggle|open|close|resync
  ShellIpc {
    target: "agenda"

    function open(): void { root.open() }
    function close(): void { root.close() }
    function toggle(): void { root.togglePanel() }
    function resync(): void { root.resync() }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.displayText
    labelVisible: true
    hasVisualContent: text !== ""
    horizontalMargin: 8.75
    verticalPadding: 8.75
    tooltipText: ""
    pressFeedbackButtons: Qt.NoButton

    onPressed: function(b) {
      if (b === Qt.RightButton) root.cycleFormat()
      else if (b === Qt.MiddleButton) { if (root.bar) root.bar.run("omarchy-menu-timezone") }
      else root.togglePanel()
    }
  }
}
