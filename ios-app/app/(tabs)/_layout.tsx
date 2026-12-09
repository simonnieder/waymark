import { NativeTabs } from "expo-router/native-tabs"

export default function Tabs() {
  return <NativeTabs>
    <NativeTabs.Trigger name="today">
      <NativeTabs.Trigger.Icon sf={{ default: "checklist", selected: "checklist.checked" }} />
      <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>
    <NativeTabs.Trigger name="calendar">
      <NativeTabs.Trigger.Icon sf="calendar" />
      <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>
    <NativeTabs.Trigger name="week">
      <NativeTabs.Trigger.Icon sf="calendar.day.timeline.leading" />
      <NativeTabs.Trigger.Label>Week</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>
  </NativeTabs>
}
