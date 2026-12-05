import QtQuick
import qs.Commons
import qs.Ui

// Omarchy's weather pill (omarchy.weather) with the temperature beside the
// icon. Mounts Omarchy's own panel, so fetching, the popup and the clicks stay
// Omarchy's; this copy of its BarWidget.qml only adds the label.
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
}
