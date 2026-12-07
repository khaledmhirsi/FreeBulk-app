import { Stack } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { formHeaderOptions, tabStackOptions } from '../../../src/ui/navigation'

/** `/edit-goals` redirects to `plan` from any tab: keep the hub underneath so Back lands on Profile. */
export const unstable_settings = { anchor: 'index' }

/**
 * Profile is a hub (the plan card, Needs You and one row per page) over SwiftUI Form pages. Every page
 * sits under an opaque bar on the page colour, so rows never slide under the title (see formHeaderOptions).
 * The hub draws its own title row (TabTitleRow), as Food does.
 */
const PAGES = [
  ['body', 'Body'],
  ['training', 'Training Days'],
  ['photo-scan', 'Photo Scan'],
  ['health', 'Health'],
  ['reminders', 'Reminders'],
  ['plan', 'Targets and Rules'],
  ['display', 'Display'],
  ['data', 'Your Data'],
  ['help', 'Help and Privacy'],
  ['numbers', 'How the Numbers Work'],
  ['about', 'About'],
  ['licences', 'Licences'],
] as const

export default function ProfileStack() {
  const theme = useTheme()
  return (
    <Stack screenOptions={tabStackOptions(theme)}>
      <Stack.Screen name="index" options={{ title: 'Profile', headerShown: false }} />
      {PAGES.map(([name, title]) => (
        <Stack.Screen key={name} name={name} options={{ title, headerLargeTitleEnabled: false, ...formHeaderOptions(theme) }} />
      ))}
    </Stack>
  )
}
