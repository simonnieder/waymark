import { Button as NativeButton, Host, Menu, RNHostView, ContextMenu } from "@expo/ui/swift-ui"
import { SymbolView } from "expo-symbols"
import type { SFSymbol } from "expo-symbols"
import { router, Stack } from "expo-router"
import type { ReactElement, ReactNode } from "react"
import { PlatformColor, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native"
import { usePlanner } from "./planner"

export const colors = {
  background: PlatformColor("systemGroupedBackground"),
  grouped: PlatformColor("secondarySystemGroupedBackground"),
  label: PlatformColor("label"),
  secondary: PlatformColor("secondaryLabel"),
  separator: PlatformColor("separator"),
  accent: PlatformColor("systemBlue"),
  green: PlatformColor("systemGreen"),
  red: PlatformColor("systemRed"),
  fill: PlatformColor("tertiarySystemFill"),
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 24, gap: 16 },
  card: { backgroundColor: colors.grouped, borderRadius: 16, overflow: "hidden" },
  row: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 9 },
  flex: { flex: 1 },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 14, backgroundColor: colors.separator },
  label: { color: colors.label, fontSize: 17 },
  caption: { color: colors.secondary, fontSize: 13 },
  heading: { color: colors.label, fontSize: 20, fontWeight: "600", marginBottom: 8, marginLeft: 2 },
  field: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 11, color: colors.label, fontSize: 17 },
  sheet: { padding: 18, gap: 16, paddingBottom: 40 },
  sheetTitle: { color: colors.label, fontSize: 24, fontWeight: "700" },
  buttonText: { color: colors.accent, fontSize: 17, fontWeight: "600" },
})

export function IconButton({ icon, label, onPress, disabled }: { icon: SFSymbol; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : pressed ? 0.55 : 1 })}>
      <SymbolView name={icon} tintColor={colors.accent} size={21} />
    </Pressable>
  )
}

export function ScreenStack({ title }: { title: string }) {
  return <Stack>
    <Stack.Screen name="index" options={{
      title,
      headerLargeTitleEnabled: true,
      headerStyle: { backgroundColor: colors.background },
      headerLargeStyle: { backgroundColor: colors.background },
      headerShadowVisible: false,
      contentStyle: { backgroundColor: colors.background },
      headerRight: () => <IconButton icon="gearshape" label="Settings" onPress={() => router.push("/settings")} />,
    }} />
  </Stack>
}

export function Screen({ children }: { children: ReactNode }) {
  const { refreshing, client, url, workspace, stale } = usePlanner()
  return <ScrollView
    style={styles.screen}
    contentInsetAdjustmentBehavior="automatic"
    contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled"
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void client.refresh()} />}
  >
    {!url && <Pressable style={[styles.card, styles.row]} onPress={() => router.push("/settings")}>
      <SymbolView name="link" size={18} tintColor={colors.accent} />
      <Text style={styles.buttonText}>Connect to your server</Text>
    </Pressable>}
    {!!url && stale && <View style={[styles.card, styles.row]} accessibilityLiveRegion="polite">
      <SymbolView name="wifi.slash" size={17} tintColor={colors.secondary} />
      <Text style={[styles.caption, styles.flex]}>{workspace ? "Offline · showing saved data" : refreshing ? "Connecting…" : "Server unavailable"}</Text>
      <IconButton icon="arrow.clockwise" label="Reconnect" onPress={() => client.setActive(true)} />
    </View>}
    {children}
  </ScrollView>
}

export type Choice = { title: string; detail?: string; id?: string; icon?: SFSymbol; destructive?: boolean; pick: () => void }

function Choices({ choices }: { choices: readonly Choice[] }) {
  return choices.map((choice) => <NativeButton key={choice.id ?? choice.title} label={choice.detail ? `${choice.title} (${choice.detail})` : choice.title} systemImage={choice.icon}
    role={choice.destructive ? "destructive" : undefined} onPress={choice.pick} />)
}

export function SelectMenu({ title, choices }: { title: string; choices: readonly Choice[] }) {
  return <Host matchContents>
    <Menu label={title} systemImage="chevron.up.chevron.down"><Choices choices={choices} /></Menu>
  </Host>
}

export function RowContextMenu({ children, choices }: { children: ReactElement; choices: readonly Choice[] }) {
  return <Host matchContents={{ vertical: true }} style={styles.flex}>
    <ContextMenu>
      <ContextMenu.Trigger><RNHostView matchContents>{children}</RNHostView></ContextMenu.Trigger>
      <ContextMenu.Items><Choices choices={choices} /></ContextMenu.Items>
    </ContextMenu>
  </Host>
}

export function SheetHeader({ title, save, disabled }: { title: string; save: () => void; disabled?: boolean }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
    <Text style={[styles.sheetTitle, styles.flex]}>{title}</Text>
    <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={9}><Text style={styles.buttonText}>Cancel</Text></Pressable>
    <Pressable onPress={save} disabled={disabled} accessibilityRole="button" hitSlop={9} style={{ opacity: disabled ? 0.4 : 1 }}>
      <Text style={styles.buttonText}>Save</Text>
    </Pressable>
  </View>
}
