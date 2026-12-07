import { router } from 'expo-router'
import { useEffect, useMemo, useRef } from 'react'
import { Alert, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  computeCalorieTarget,
  computeMacros,
  KCAL_PER_LB,
  LB_PER_KG,
  MACRO_RULES,
  referenceWeightKg,
  type BodyInputs,
} from '@nutai/goals'
import { persistOnboarding } from '../../src/onboarding/persist'
import { CARBS_FLOORED_NOTE, MINOR_NOTE, REFERENCE_NOTE, planInputs, shownBmr } from '../../src/onboarding/plan-core'
import { activityFor, ageFrom, kgToLb, lbToKg, useAnswers } from '../../src/onboarding/store'
import { areaColor } from '../../src/theme/area'
import { useMotionScale, useTheme } from '../../src/theme/ThemeProvider'
import { motion } from '../../src/theme/tokens'
import { ActivityRings } from '../../src/ui/ActivityRings'
import { BigButton } from '../../src/ui/BigButton'
import { HighlightCard, Metric } from '../../src/ui/Card'
import { haptics } from '../../src/ui/haptics'
import { ListRow, ListSection } from '../../src/ui/List'
import { Notice } from '../../src/ui/Notice'
import { Text } from '../../src/ui/Text'

const HEADLINE = { gain: 'Your plan to build muscle', lose: 'Your plan to lose fat', maintain: 'Your plan to maintain' } as const

/** One line of why protein leads, per direction. */
const WHY = {
  gain: 'Protein supports the muscle your training builds, so it comes first. Calories set how fast you gain.',
  lose: 'Protein supports the muscle you keep while you lose fat, so it comes first. Calories set the pace.',
  maintain: 'Protein supports the muscle you have, so it comes first. Calories hold your weight steady.',
} as const

/**
 * The plan.
 *
 * Protein first, in grams and per kilogram, then calories, then the arithmetic
 * behind both. Every number here can be traced, and the safety floor explains
 * itself in words whenever it fires. No projection chart and no social proof:
 * neither would be data.
 */
export default function PlanScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const a = useAnswers()
  const saved = useRef(false)
  const still = useMotionScale() === 0
  const revealed = useRef(false)

  // The reveal: the rings fill (ActivityRings draws them full at once under Reduce Motion), then one success tap.
  useEffect(() => {
    if (revealed.current) return
    const timer = setTimeout(
      () => {
        revealed.current = true
        haptics.success()
      },
      still ? 0 : motion.ring,
    )
    return () => clearTimeout(timer)
  }, [still])

  const plan = useMemo(() => {
    const inputs = planInputs(a)
    const body: BodyInputs = {
      sex: a.sex ?? 'unspecified',
      weightKg: a.weightKg ?? 80,
      heightCm: a.heightCm ?? 170,
      ageYears: ageFrom(a, Date.now()),
    }
    const target = computeCalorieTarget({
      ...body,
      activity: activityFor(a.workoutsPerWeek),
      goal: inputs.goal,
      rateLbPerWeek: inputs.rateLbPerWeek,
    })
    const macros = computeMacros(target.target, body.weightKg, inputs.goal, a.heightCm)
    return { ...inputs, target, macros }
  }, [a])

  const imperial = a.units === 'imperial'
  const gaining = plan.goal === 'gain'
  const perKg = MACRO_RULES[plan.goal].proteinPerKg
  const refKg = referenceWeightKg(a.weightKg ?? 80, a.heightCm)
  const pace = imperial ? `${plan.rateLbPerWeek.toFixed(2)} lb` : `${lbToKg(plan.rateLbPerWeek).toFixed(2)} kg`
  const fmtKg = (kg: number) => (imperial ? `${kgToLb(kg).toFixed(1)} lb` : `${kg.toFixed(1)} kg`)

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 48 }}
        showsVerticalScrollIndicator={false}
      >
        <Text variant="title1" weight="700" accessibilityRole="header">
          {HEADLINE[plan.goal]}
        </Text>
        {plan.targetKg != null ? (
          <Text variant="subheadline" tone="secondary" style={{ marginTop: 4 }}>
            {`Goal weight ${fmtKg(plan.targetKg)}, at about ${pace} a week.`}
          </Text>
        ) : null}

        <View style={styles.reveal}>
          <ActivityRings
            size={168}
            thickness={20}
            gap={4}
            accessibilityLabel={`Your daily targets: ${plan.macros.protein_g} grams of protein and ${Math.round(plan.target.target).toLocaleString()} calories`}
            rings={[
              { key: 'protein', progress: 1, color: areaColor(theme, 'protein') },
              { key: 'kcal', progress: 1, color: areaColor(theme, 'food') },
            ]}
          />
          {/* The ring's label already says the protein: VoiceOver and TalkBack read it once. */}
          <View style={styles.revealNumber} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text variant="largeTitle" weight="800" rounded tabular align="center" color={areaColor(theme, 'protein')}>
              {`${plan.macros.protein_g} g`}
            </Text>
            <Text variant="subheadline" tone="secondary" align="center">
              Protein a day
            </Text>
          </View>
        </View>

        <HighlightCard icon="meat" title="Protein, Every Day" tint={theme.protein} style={{ marginTop: 16 }}>
          <Text variant="subheadline" weight="600">
            {`${perKg} g per kg of ${plan.macros.referenceCapped ? 'reference' : 'body'} weight${imperial ? ` (${(perKg / LB_PER_KG).toFixed(2)} g per lb)` : ''}`}
          </Text>
          <Text variant="subheadline" tone="secondary" style={{ marginTop: 6 }}>
            {WHY[plan.goal]}
          </Text>
        </HighlightCard>

        <HighlightCard icon="flame" title="Calories" tint={theme.nutrition} meta="Editable anytime" style={{ marginTop: 12 }}>
          <Metric value={Math.round(plan.target.target).toLocaleString()} unit="kcal" />
          <View style={styles.macroRow}>
            <MacroTile label="Carbs" value={plan.macros.carbs_g} color={theme.carbs} />
            <MacroTile label="Fat" value={plan.macros.fat_g} color={theme.fat} />
          </View>
        </HighlightCard>

        {plan.deficitWithheld ? (
          <View style={{ marginTop: 16 }}>
            <Notice tone="uncertain" title="No Deficit Set">
              {plan.deficitWithheld === 'minor'
                ? MINOR_NOTE
                : 'Your current or goal weight is below a BMI of 18.5, so this plan holds your calories at maintenance instead of cutting them. You can find support resources in Profile, under Help and Privacy.'}
            </Notice>
          </View>
        ) : null}

        {/* The floor clamp explains itself, in words, right where it applied. */}
        {plan.target.floorApplied ? (
          <View style={{ marginTop: 16 }}>
            <Notice tone="uncertain" title="We Raised Your Target">
              {`${plan.target.floorExplanation} FreeBulk does not set targets below this. If you think you need less, talk to a doctor or dietitian.`}
            </Notice>
          </View>
        ) : null}

        {plan.macros.referenceCapped ? (
          <View style={{ marginTop: 12 }}>
            <Notice tone="uncertain">{REFERENCE_NOTE}</Notice>
          </View>
        ) : null}

        {plan.macros.carbsFloored ? (
          <View style={{ marginTop: 12 }}>
            <Notice tone="uncertain">{CARBS_FLOORED_NOTE}</Notice>
          </View>
        ) : null}

        {plan.target.warnings.map((w) => (
          <View key={w} style={{ marginTop: 12 }}>
            <Notice tone="uncertain">{w}</Notice>
          </View>
        ))}

        {/* What a new user can do the minute they land, so the first log is not a guess. */}
        <ListSection inset={false} title="What Works Right Now">
          <ListRow icon="search" title="Search: works offline" />
          <ListRow icon="bowl" title="Meals: no-cook ideas you can log in one tap" />
          <ListRow icon="pencil" title="Describe: type what you ate" />
          <ListRow icon="camera" title="Photo scan: optional, set it up later in Profile" iconColor={theme.textFaint} />
        </ListSection>

        <ListSection inset={false} title="How We Got There" footer="No black box. Check our arithmetic.">
          <ListRow title="Energy at Rest (BMR)" value={`${Math.round(shownBmr(plan.target.bmr)).toLocaleString()} kcal`} />
          <ListRow
            title="Daily Burn Estimate"
            subtitle={`Energy at rest × activity (${activityFor(a.workoutsPerWeek)})`}
            value={`${Math.round(plan.target.tdee).toLocaleString()} kcal`}
          />
          {plan.goal !== 'maintain' ? (
            <ListRow
              title={`${gaining ? '+' : '−'} ${pace} a week`}
              value={`${gaining ? '+' : '−'}${Math.round((plan.rateLbPerWeek * KCAL_PER_LB) / 7)} kcal`}
            />
          ) : null}
          <ListRow title="Your Daily Calories" value={`${Math.round(plan.target.target).toLocaleString()} kcal`} />
          <ListRow
            title={`Protein: ${perKg} g × ${refKg.toFixed(1)} kg${imperial ? ` (${fmtKg(refKg)})` : ''}`}
            value={`${plan.macros.protein_g} g`}
          />
        </ListSection>

        <Text variant="footnote" tone="secondary" style={{ marginTop: 20 }}>
          These are estimates from population equations, not measurements of you. FreeBulk is not a medical device.
          Adjust anything that does not fit, and talk to a dietitian or doctor before making medical decisions.
        </Text>
      </ScrollView>

      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <BigButton
          title="Start Tracking"
          area="protein"
          onPress={() => {
            // Straight to Summary: nothing about photo scan is needed before the
            // first log (Profile and the scan screens' Configure API Key set it up).
            // Once per visit, so a double tap does not append a second goal row.
            if (saved.current) return
            saved.current = true
            void persistOnboarding(a, plan.target, plan.macros).then(
              () => router.replace('/'),
              () => {
                // The answers stay in the store, so tapping again retries the same plan.
                saved.current = false
                Alert.alert(
                  'Your Plan Was Not Saved',
                  'It could not be written to this phone. Your answers are kept: tap Start Tracking to try again.',
                )
              },
            )
          }}
        />
      </View>
    </View>
  )
}

function MacroTile({ label, value, color }: { label: string; value: number; color: string }) {
  const theme = useTheme()
  return (
    <View style={[styles.macroTile, { backgroundColor: theme.bgSunken }]} accessible accessibilityLabel={`${label} ${Math.round(value)} grams`}>
      <Text variant="subheadline" weight="600" color={color}>
        {label}
      </Text>
      <Text variant="title3" weight="700" rounded tabular>
        {`${Math.round(value)} g`}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  reveal: { alignItems: 'center', marginTop: 20, gap: 12 },
  revealNumber: { gap: 2 },
  macroRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  macroTile: { flex: 1, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, borderCurve: 'continuous', gap: 2 },
  dock: { paddingHorizontal: 20, paddingTop: 12 },
})
