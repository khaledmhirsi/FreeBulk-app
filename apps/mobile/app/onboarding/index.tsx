import { router } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { areaColor } from '../../src/theme/area'
import { useTheme } from '../../src/theme/ThemeProvider'
import { ActivityRings } from '../../src/ui/ActivityRings'
import { Button } from '../../src/ui/Button'
import { Text } from '../../src/ui/Text'

/**
 * Welcome.
 *
 * Two deliberate departures from the reference:
 *
 *   NO "Already have an account? Sign In". There are no accounts. There is no
 *   server. Offering a sign-in link that cannot work would be the first thing a
 *   new user tapped and the first promise broken.
 *
 *   NO language pill. English is the only shipped locale; a picker with one
 *   option is a control that lies about what it does.
 */
export default function Welcome() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={[styles.root, { paddingTop: insets.top }]}
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical={false}
    >
      <View style={styles.hero} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {/* The Summary hero's rings: protein outside, calories inside. */}
        <ActivityRings
          size={196}
          thickness={24}
          gap={4}
          accessibilityLabel="Example protein and calorie rings"
          rings={[
            { key: 'protein', progress: 0.72, color: areaColor(theme, 'protein') },
            { key: 'kcal', progress: 0.55, color: areaColor(theme, 'food') },
          ]}
        />
      </View>

      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <Text variant="largeTitle" align="center" accessibilityRole="header">
          Hit Your Protein.{'\n'}Every Day.
        </Text>
        <View style={styles.loops}>
          {['Log in seconds.', 'Know what to eat next.', 'See you are on track.'].map((line) => (
            <Text key={line} variant="title3" weight="600" align="center">
              {line}
            </Text>
          ))}
        </View>
        <Text variant="body" tone="secondary" align="center" style={styles.lede}>
          No account. No subscription. Your log stays on this phone. Photos and text you ask the AI to read go to the AI provider you choose. Google’s ML Kit, which reads text in photos on the phone, sends Google usage and diagnostic data. Nothing else leaves this phone unless you share or save it yourself.
        </Text>

        <View style={styles.actions}>
          <Button title="Get Started" onPress={() => router.push('/onboarding/goal' as never)} block size="large" />
          <Button title="Restore from a Backup" variant="plain" onPress={() => router.push('/onboarding/restore' as never)} block />
          <Button title="Privacy" variant="plain" onPress={() => router.push('/privacy' as never)} block />
        </View>
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  // flexGrow: fills the screen at normal sizes, scrolls at accessibility sizes.
  root: { flexGrow: 1 },
  hero: { flex: 1, minHeight: 240, alignItems: 'center', justifyContent: 'center' },
  bottom: { paddingHorizontal: 20 },
  loops: { marginTop: 14, gap: 2 },
  lede: { marginTop: 12, marginHorizontal: 12 },
  actions: { marginTop: 32, gap: 6 },
})
