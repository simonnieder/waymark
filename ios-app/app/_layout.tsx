import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router"
import { useColorScheme } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { PlannerProvider, usePlanner } from "../src/planner"
import { colors, styles } from "../src/ui"

function Navigation() {
  const { ready } = usePlanner()
  if (!ready) return null
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
    <Stack.Screen name="index" />
    <Stack.Screen name="(tabs)" />
    <Stack.Screen name="settings" options={sheet} />
    <Stack.Screen name="task" options={sheet} />
    <Stack.Screen name="entry" options={sheet} />
  </Stack>
}

const sheet = { presentation: "formSheet" as const, sheetAllowedDetents: [0.55, 1], sheetGrabberVisible: true }

export default function App() {
  const theme = useColorScheme() === "dark" ? DarkTheme : DefaultTheme
  return <GestureHandlerRootView style={styles.screen}>
    <ThemeProvider value={theme}><PlannerProvider><Navigation /></PlannerProvider></ThemeProvider>
  </GestureHandlerRootView>
}
