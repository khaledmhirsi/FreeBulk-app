import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import type { WeightPoint } from '@nutai/goals'
import { weightHistory } from '../../../src/data/repo'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { ListRow, ListSection } from '../../../src/ui/List'
import { ScrollScreen } from '../../../src/ui/ScrollScreen'
import { Text } from '../../../src/ui/Text'

const LB_PER_KG = 2.20462

/**
 * Every weigh-in, newest first, grouped by month — the Apple Health
 * "Show All Data" list for Body Mass.
 */
export default function AllWeightData() {
  const { prefs } = usePreferences()
  const [points, setPoints] = useState<WeightPoint[]>([])

  useFocusEffect(
    useCallback(() => {
      let alive = true
      void weightHistory().then((p) => {
        if (alive) setPoints(p)
      })
      return () => {
        alive = false
      }
    }, []),
  )

  const imperial = prefs?.units === 'imperial'
  const unit = imperial ? 'lb' : 'kg'

  const months = useMemo(() => {
    const groups = new Map<string, WeightPoint[]>()
    for (const p of [...points].reverse()) {
      const d = new Date(p.day * 86_400_000)
      const key = d.toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' })
      groups.set(key, [...(groups.get(key) ?? []), p])
    }
    return [...groups.entries()]
  }, [points])

  return (
    <ScrollScreen contentContainerStyle={{ paddingBottom: 60 }}>
      {months.length === 0 ? (
        <View style={styles.empty}>
          <Text variant="headline">No Data</Text>
          <Text variant="subheadline" tone="secondary" align="center">
            Weigh-ins you log appear here.
          </Text>
        </View>
      ) : (
        months.map(([month, entries]) => (
          <ListSection key={month} title={month}>
            {entries.map((p) => {
              const d = new Date(p.day * 86_400_000)
              const value = (imperial ? p.weightKg * LB_PER_KG : p.weightKg).toFixed(1)
              return (
                <ListRow
                  key={p.day}
                  title={`${value} ${unit}`}
                  value={d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}
                />
              )
            })}
          </ListSection>
        ))
      )}
    </ScrollScreen>
  )
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: 4, paddingVertical: 80, paddingHorizontal: 24 },
})
