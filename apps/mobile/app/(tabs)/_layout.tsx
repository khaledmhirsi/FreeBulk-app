import { usePathname } from 'expo-router'
import { NativeTabs } from 'expo-router/unstable-native-tabs'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import { setLastTab } from '../../src/hooks/last-tab'
import { useTheme } from '../../src/theme/ThemeProvider'

/**
 * Five tabs on the system tab bar (Home, Food, Workouts, Progress, Profile):
 * UITabBarController on iOS (Liquid Glass on iOS 26, minimising as you scroll),
 * Material 3 bottom navigation on Android.
 *
 * GROUPS IS GONE. A social feed cannot be local-first without a server we
 * operate, it needs Apple 1.2 moderation machinery before it can ship at all,
 * and it is the highest eating-disorder-risk surface in this product category.
 * Cutting it is the decision, not a gap.
 *
 * The "+" is not a tab: it lives in every tab's navigation bar on iOS and as an
 * extended FAB on Android (src/ui/AddMenu), always opening real logging. The
 * reference paywalls that button, which is the direct cause of its
 * most-reported complaint. No IAP is configured anywhere in this project, which
 * is what leaves App Store Guideline 3.1.1 nothing to attach to.
 */
export default function TabLayout() {
  const theme = useTheme()
  // Which tab is on screen, for Food's visits; a screen pushed on top of the tabs leaves it as it was.
  const pathname = usePathname()
  useEffect(() => setLastTab(pathname), [pathname])
  return (
    <NativeTabs
      minimizeBehavior="onScrollDown"
      {...(Platform.OS === 'android'
        ? {
            backgroundColor: theme.bgElevated,
            indicatorColor: theme.tintContainer,
            labelVisibilityMode: 'labeled' as const,
          }
        : {})}
    >
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} md="dashboard" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="food">
        <NativeTabs.Trigger.Icon sf="fork.knife" md="restaurant" />
        <NativeTabs.Trigger.Label>Food</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="workouts">
        <NativeTabs.Trigger.Icon sf={{ default: 'dumbbell', selected: 'dumbbell.fill' }} md="fitness_center" />
        <NativeTabs.Trigger.Label>Workouts</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="progress">
        <NativeTabs.Trigger.Icon sf="chart.line.uptrend.xyaxis" md="monitoring" />
        <NativeTabs.Trigger.Label>Progress</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} md="account_circle" />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
