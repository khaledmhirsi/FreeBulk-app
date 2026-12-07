import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Share, StyleSheet, View } from 'react-native'
import { Button } from '../../ui/Button'
import { ListItem, ListRow, ListSection } from '../../ui/List'
import { Notice } from '../../ui/Notice'
import { Segmented } from '../../ui/Segmented'
import { loadStapleMeals } from './coach'
import { stapleList, staplesText, STAPLE_DAYS, STAPLE_MEALS_PER_DAY } from './staples-core'

const DAY_OPTIONS = STAPLE_DAYS.map((d) => ({ value: String(d), label: `${d} Days` }))

/**
 * Staples: the short shop that makes the no-cook plan possible. Nothing here is
 * typed in: the meals are the ones the user pinned or logs most, the amounts
 * are those meals' ingredient weights over the chosen days (staples-core.ts).
 * Ticks are a shopping aid, kept only while the list is on screen.
 * Rendered inside a ScrollScreen: by /staples on its own and as a section of My Meals.
 */
export function StaplesList({ title }: { title?: string }) {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof loadStapleMeals>> | null>(null)
  const [days, setDays] = useState<number>(5)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    let alive = true
    void loadStapleMeals().then(
      (p) => alive && setPlan(p),
      () => alive && setPlan({ meals: [], own: false, toppedUp: false, units: new Map() }),
    )
    return () => {
      alive = false
    }
  }, [])

  const sections = useMemo(() => (plan ? stapleList(plan.meals.map((o) => o.fast!), days, plan.units) : []), [plan, days])

  if (!plan) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator />
      </View>
    )
  }

  const toggle = (key: string) =>
    setChecked((prev) => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })

  if (sections.length === 0) {
    return <Notice style={styles.notice}>The food database is not available, so there is no list to build yet.</Notice>
  }

  return (
    <>
      <ListSection
        title={title}
        footer={`${STAPLE_MEALS_PER_DAY} fast meals a day for ${days} days, rotating through ${
          plan.own
            ? plan.toppedUp
              ? 'the meals you pinned or log most, plus the best fits for your targets'
              : 'the meals you pinned or log most'
            : 'the meals that best fit your targets (pin your own in My Meals to change this)'
        }: ${plan.meals.map((m) => m.name).join('; ')}. Amounts are rounded up to what a shop sells.`}
      >
        <ListItem>
          <Segmented options={DAY_OPTIONS} value={String(days)} onChange={(v) => setDays(Number(v))} accessibilityLabel="Days to shop for" />
        </ListItem>
      </ListSection>

      {sections.map((section) => (
        <ListSection key={section.group} title={section.title}>
          {section.lines.map((line) => {
            const on = checked.has(line.key)
            return (
              <ListRow
                key={line.key}
                title={line.name}
                subtitle={line.used}
                value={line.amount}
                accessory={on ? 'check' : 'none'}
                selected={on}
                accessibilityLabel={`${line.name}, ${line.amount}, ${on ? 'ticked' : 'not ticked'}`}
                onPress={() => toggle(line.key)}
              />
            )
          })}
        </ListSection>
      ))}

      <View style={styles.actions}>
        <Button
          title="Share List"
          icon="export"
          block
          onPress={() => void Share.share({ message: staplesText(sections, days) }).catch(() => undefined)}
        />
        <Button title="Clear" variant="secondary" block disabled={checked.size === 0} onPress={() => setChecked(new Set())} />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', paddingVertical: 48 },
  notice: { marginHorizontal: 16, marginTop: 20 },
  actions: { marginHorizontal: 16, marginTop: 24, gap: 10 },
})
