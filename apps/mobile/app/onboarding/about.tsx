import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useState } from 'react'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import { BirthDatePicker } from '../../src/components/onboarding/BirthDatePicker'
import { OnboardingScreen } from '../../src/components/onboarding/Chrome'
import { nextRoute, stepIndex, totalSteps } from '../../src/onboarding/flow'
import { ageFrom, setAnswer, useAnswers } from '../../src/onboarding/store'
import { useTheme } from '../../src/theme/ThemeProvider'
import { Icon, type IconName } from '../../src/ui/Icon'
import { Text } from '../../src/ui/Text'

const IOS = Platform.OS === 'ios'
const SEXES: ReadonlyArray<{ key: 'male' | 'female' | 'unspecified'; label: string; icon: IconName }> = [
  { key: 'male', label: 'Male', icon: 'male' },
  { key: 'female', label: 'Female', icon: 'female' },
  { key: 'unspecified', label: 'Other', icon: 'nonbinary' },
]

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function formatDate(d: Date): string {
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

/** Sex and birth date: the two Mifflin-St Jeor inputs that are not measurements. */
export default function AboutScreen() {
  const a = useAnswers()
  const theme = useTheme()

  const today = new Date()
  const thisYear = today.getFullYear()
  const [date, setDate] = useState(() => new Date(a.birthYear ?? 2000, (a.birthMonth ?? 1) - 1, a.birthDay ?? 1))

  const minDate = new Date(thisYear - 100, 0, 1)
  // 13 today, not 13 by the end of this year: 31 December let a 12-year-old through.
  const maxDate = new Date(thisYear - 13, today.getMonth(), today.getDate())

  const onDateChange = (selectedDate: Date) => {
    setDate(selectedDate)
    setAnswer('birthYear', selectedDate.getFullYear())
    setAnswer('birthMonth', selectedDate.getMonth() + 1)
    setAnswer('birthDay', selectedDate.getDate())
  }

  // The same function the plan's under-18 guard uses.
  const age = ageFrom({ birthYear: date.getFullYear(), birthMonth: date.getMonth() + 1, birthDay: date.getDate() }, Date.now())

  return (
    <OnboardingScreen
      step={stepIndex('about', a.goal)}
      total={totalSteps(a.goal)}
      title="About You"
      subtitle="Both go into the equation that estimates the calories you burn at rest."
      // The birth date always has a value inside the picker's bounds; sex has none until chosen.
      ctaDisabled={a.sex == null}
      onCta={() => {
        if (a.birthYear == null) onDateChange(date)
        router.push(nextRoute('about', a.goal) as never)
      }}
    >
      <Label>Sex</Label>
      <View style={styles.tiles} accessibilityRole="radiogroup" accessibilityLabel="Sex">
        {SEXES.map((s) => {
          const selected = a.sex === s.key
          return (
            <Pressable
              key={s.key}
              accessibilityRole="radio"
              accessibilityLabel={s.label}
              accessibilityState={{ selected }}
              onPress={() => {
                void Haptics.selectionAsync()
                setAnswer('sex', s.key)
              }}
              android_ripple={{ color: theme.border as string }}
              style={[
                styles.tile,
                {
                  backgroundColor: selected ? theme.tintContainer : theme.bgElevated,
                  borderColor: selected ? theme.tint : 'transparent',
                },
              ]}
            >
              <Icon name={s.icon} size={28} color={selected ? theme.onTintContainer : theme.textMuted} />
              <Text
                variant="subheadline"
                weight={selected ? '600' : '500'}
                style={{ marginTop: 6, color: selected ? theme.onTintContainer : theme.text }}
              >
                {s.label}
              </Text>
            </Pressable>
          )
        })}
      </View>

      <Label style={{ marginTop: 24 }}>Birth Date</Label>
      <View style={[styles.card, { backgroundColor: theme.bgElevated }]}>
        <View
          style={styles.readout}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${formatDate(date)}, ${age} years old`}
        >
          <Text style={styles.age} weight="700" rounded tabular maxFontSizeMultiplier={1.3}>
            {age}
          </Text>
          <Text variant="body" tone="secondary">
            {' years old'}
          </Text>
        </View>
        <BirthDatePicker date={date} onDateChange={onDateChange} minDate={minDate} maxDate={maxDate} />
      </View>
    </OnboardingScreen>
  )
}

/** The same header a list section draws. */
function Label({ children, style }: { children: string; style?: { marginTop: number } }) {
  return (
    <Text
      variant={IOS ? 'headline' : 'subheadline'}
      tone={IOS ? 'secondary' : 'tint'}
      weight={IOS ? '600' : '500'}
      accessibilityRole="header"
      style={[styles.label, style]}
    >
      {children}
    </Text>
  )
}

const styles = StyleSheet.create({
  label: { marginHorizontal: 16, marginBottom: IOS ? 10 : 8 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: {
    flex: 1,
    minHeight: 88,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  card: { borderRadius: IOS ? 26 : 20, borderCurve: 'continuous', overflow: 'hidden', paddingBottom: 8 },
  readout: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', paddingTop: 16, paddingBottom: 4 },
  age: { fontSize: 34, lineHeight: 41 },
})
