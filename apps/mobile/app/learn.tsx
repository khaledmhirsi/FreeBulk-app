import { router, useLocalSearchParams, type Href } from 'expo-router'
import { useState } from 'react'
import { AccessibilityInfo, Linking, StyleSheet, View } from 'react-native'
import { completeLesson, lessonMinutes as minutes, useGame, type Lesson } from '../src/features/game'
import { useTheme } from '../src/theme/ThemeProvider'
import { Button } from '../src/ui/Button'
import { CARD_RADIUS } from '../src/ui/Card'
import { haptics } from '../src/ui/haptics'
import { Icon } from '../src/ui/Icon'
import { ListRow, ListSection } from '../src/ui/List'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { StepProgress } from '../src/ui/StepProgress'
import { Text } from '../src/ui/Text'
import { closeModal } from '../src/ui/useCloseModal'

/** Where a lesson's "do it today" happens, when the app has a screen for it. */
function actionRoute(action: string): { title: string; href: Href } | null {
  if (/weigh/i.test(action)) return { title: 'Log Weight', href: '/log-weight' }
  if (/\b(log|meal|eat|snack|protein|breakfast|dinner|lunch)/i.test(action)) return { title: 'Log a Meal', href: '/describe' }
  return null
}

/**
 * Learn: a single path of short lessons. Finished ones are ticked and stay
 * readable, the next one is the obvious first action, and one more opens each
 * day anything is logged.
 *
 * `?lesson=<id>` opens straight into a lesson (the Home lesson card uses it).
 * The under-fuelling lesson is a safety lesson: open from day one.
 */
export default function Learn() {
  const theme = useTheme()
  const g = useGame()
  const params = useLocalSearchParams<{ lesson?: string }>()
  const [openId, setOpenId] = useState<string | null>(params.lesson ?? null)

  const steps = g?.lessons.steps ?? []
  // A locked lesson cannot be opened by a hand-typed link either.
  const open = steps.find((s) => s.lesson.id === openId && s.state !== 'locked')
  const firstLocked = steps.find((s) => s.state === 'locked')?.lesson.id
  const next = g?.lessons.next ?? null
  const done = g?.lessons.doneCount ?? 0

  return (
    <>
      <SheetActions confirm={{ label: 'Done', onPress: () => closeModal() }} />
      <ScrollScreen>
        {open ? (
          <Reader key={open.lesson.id} lesson={open.lesson} alreadyDone={open.state === 'done'} onClose={() => setOpenId(null)} />
        ) : g ? (
          <>
            <View style={styles.header}>
              <View accessible accessibilityLabel={`${done} of ${steps.length} lessons finished`} style={styles.gap}>
                <Text variant="footnote" weight="600" tone="secondary">{`${done} of ${steps.length} lessons`}</Text>
                <View style={[styles.track, { backgroundColor: theme.bgSunken }]}>
                  <View style={[styles.bar, { backgroundColor: theme.protein, width: `${steps.length ? (done / steps.length) * 100 : 0}%` }]} />
                </View>
              </View>
              {next ? (
                <View style={[styles.card, styles.gap, { backgroundColor: theme.bgElevated }]}>
                  <Text variant="footnote" weight="600" tone="secondary">{`Next lesson · ${minutes(next)}`}</Text>
                  <Text variant="title3" accessibilityRole="header">
                    {next.title}
                  </Text>
                  <Button title="Start Lesson" block onPress={() => setOpenId(next.id)} accessibilityLabel={`Start lesson: ${next.title}`} />
                </View>
              ) : (
                <Text variant="subheadline" tone="secondary">
                  {done === steps.length
                    ? 'Every lesson finished. Re-open any of them below.'
                    : 'Your next lesson opens after your next logged day. Short lessons for lifters, each with one thing to try today.'}
                </Text>
              )}
            </View>
            <ListSection title="Your Path">
              {steps.map(({ lesson, state }) =>
                state === 'locked' ? (
                  <ListRow
                    key={lesson.id}
                    title={lesson.title}
                    subtitle={lesson.id === firstLocked ? 'Unlocks after your next logged day' : 'Unlocks as you keep logging'}
                    icon="lock"
                    iconColor={theme.neutral}
                    disabled
                    accessibilityLabel={`${lesson.title}. Locked. ${lesson.id === firstLocked ? 'Unlocks after your next logged day' : 'Unlocks as you keep logging'}.`}
                  />
                ) : (
                  <ListRow
                    key={lesson.id}
                    title={lesson.title}
                    subtitle={state === 'done' ? 'Finished · read again' : `${state === 'next' ? 'Next lesson' : 'Open any time'} · ${minutes(lesson)}`}
                    icon={state === 'next' ? 'sparkles' : state === 'done' ? 'check' : 'info'}
                    iconColor={state === 'next' ? theme.protein : state === 'done' ? theme.affirm : theme.neutral}
                    onPress={() => setOpenId(lesson.id)}
                    accessibilityLabel={`${lesson.title}. ${state === 'next' ? 'Next lesson' : state === 'done' ? 'Finished' : 'Open any time'}.`}
                  />
                ),
              )}
            </ListSection>
          </>
        ) : null}
      </ScrollScreen>
    </>
  )
}

function Reader({ lesson, alreadyDone, onClose }: { lesson: Lesson; alreadyDone: boolean; onClose: () => void }) {
  const theme = useTheme()
  const [i, setI] = useState(0)
  const [finished, setFinished] = useState(false)
  // One step per card, then a last step for "do it today" and the source.
  const total = lesson.cards.length + 1
  const last = i === lesson.cards.length
  const route = actionRoute(lesson.action)
  const sources = [lesson.source, ...(lesson.extraSource ? [lesson.extraSource] : [])]

  const go = (to: number) => {
    haptics.selection()
    setI(to)
    AccessibilityInfo.announceForAccessibility(lesson.cards[to] ?? `Do it today: ${lesson.action}`)
  }

  const finish = () => {
    if (alreadyDone) return onClose()
    void completeLesson(lesson.id)
      .then(() => {
        haptics.success()
        setFinished(true)
        AccessibilityInfo.announceForAccessibility('Lesson finished.')
      })
      .catch(() => undefined)
  }

  if (finished) {
    return (
      <View style={[styles.reader, styles.done]}>
        <Icon name="check" size={44} color={theme.affirm} />
        <Text variant="title2" accessibilityRole="header" style={styles.center}>
          Lesson Finished
        </Text>
        <Text variant="body" tone="secondary" style={styles.center}>
          {lesson.action}
        </Text>
        {route ? <Button title={route.title} block onPress={() => router.push(route.href)} /> : null}
        <Button title="Done" variant={route ? 'plain' : 'primary'} block onPress={() => closeModal()} />
        <Button title="All Lessons" variant="plain" onPress={onClose} />
      </View>
    )
  }

  return (
    <View style={styles.reader}>
      <Text variant="title2" accessibilityRole="header">
        {lesson.title}
      </Text>
      <View style={styles.progress} accessible accessibilityLabel={`Card ${i + 1} of ${total}`}>
        <StepProgress step={i + 1} total={total} />
        <Text variant="footnote" tone="secondary" tabular>{`${i + 1} of ${total}`}</Text>
      </View>

      {last ? (
        <>
          <Notice tone="info" icon="target" title="Do It Today">
            {lesson.action}
          </Notice>
          {route ? <Button title={route.title} variant="secondary" block onPress={() => router.push(route.href)} /> : null}
          <ListSection title={sources.length > 1 ? 'Sources' : 'Source'} inset={false}>
            {sources.map((source) => (
              <ListRow
                key={source.url}
                title={source.label}
                icon="link"
                iconColor={theme.neutral}
                accessibilityRole="link"
                accessibilityHint="Opens the source in your browser"
                onPress={() => void Linking.openURL(source.url).catch(() => undefined)}
              />
            ))}
          </ListSection>
          {lesson.note ? (
            <Text variant="footnote" tone="secondary">
              {lesson.note}
            </Text>
          ) : null}
        </>
      ) : (
        <View style={[styles.card, styles.lessonCard, { backgroundColor: theme.bgElevated }]}>
          <Text variant="title3" weight="400">
            {lesson.cards[i]}
          </Text>
        </View>
      )}

      <View style={styles.actions}>
        <Button
          title={last ? (alreadyDone ? 'Close Lesson' : 'Finish') : 'Next'}
          block
          onPress={last ? finish : () => go(i + 1)}
        />
        {i > 0 ? <Button title="Back" variant="plain" onPress={() => go(i - 1)} /> : null}
        <Button title="All Lessons" variant="plain" onPress={onClose} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
  gap: { gap: 8 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  reader: { paddingHorizontal: 16, paddingTop: 12, gap: 16 },
  done: { alignItems: 'center', paddingTop: 32 },
  center: { textAlign: 'center' },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  card: { borderRadius: CARD_RADIUS, borderCurve: 'continuous', padding: 20 },
  lessonCard: { minHeight: 180, justifyContent: 'center' },
  actions: { alignItems: 'center', gap: 4, marginTop: 4 },
})
