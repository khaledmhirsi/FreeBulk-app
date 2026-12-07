import { Fragment, type ReactNode, type Ref } from 'react'
import { type ColorValue, type ScrollView, type ScrollViewProps, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'
import { layout, space } from '../../theme/tokens'
import { ADD_MENU_CLEARANCE } from '../../ui/AddMenu'
import { ScrollScreen } from '../../ui/ScrollScreen'
import { WeekStrip } from './WeekStrip'

/** What `useSelectedDay` returns: the one selection Home, Food and Workouts share. */
interface SelectedDay {
  today: string
  offset: number
  select: (offset: number) => void
}

interface Marks {
  /** Dates (YYYY-MM-DD) that get a dot under the day number. */
  marked?: ReadonlySet<string>
  markedLabel?: string
  /** The dot's colour; `theme.activity` when absent. */
  markColor?: ColorValue
  /** Past days with no workout, drawn as a moon. */
  restDays?: ReadonlySet<string>
  /** Pinned above the week strip: the tab's title row. */
  title?: ReactNode
}

/**
 * The week strip as a fixed bar under the navigation bar: it does not scroll with the page.
 * One height, one padding and the screen's own background on every tab that has it, so the strip
 * stays exactly where it is when you switch between Home, Food and Workouts. No hairline: neither
 * platform's bar draws one here (headerShadowVisible is off).
 */
export function DayHeader({ day, marked, markedLabel, markColor, restDays, title }: { day: SelectedDay } & Marks) {
  const theme = useTheme()
  return (
    <View style={{ backgroundColor: theme.bg }}>
      {title}
      <View style={styles.bar}>
        <WeekStrip
          today={day.today}
          offset={day.offset}
          onSelect={day.select}
          {...(marked ? { marked } : {})}
          {...(markedLabel ? { markedLabel } : {})}
          {...(markColor ? { markColor } : {})}
          {...(restDays ? { restDays } : {})}
        />
      </View>
    </View>
  )
}

/**
 * A tab page for the selected day: the pinned day header, and the page scrolling below it.
 * The page is clipped at the header's lower edge, so nothing shows through the strip.
 */
export function DayScreen({
  day,
  marked,
  markedLabel,
  markColor,
  restDays,
  title,
  scrollRef,
  onScroll,
  children,
}: {
  day: SelectedDay
  children: ReactNode
  /** For a page that scrolls itself (Workouts keeps a tapped muscle above its sheet). */
  scrollRef?: Ref<ScrollView>
  onScroll?: ScrollViewProps['onScroll']
} & Marks) {
  const { fontScale } = useWindowDimensions()
  return (
    // Reversed, so the header is on top while the scroll view stays the screen's first native view:
    // that is the one UIKit follows for the tab bar (it minimises as you scroll) and its scroll edge.
    <View style={styles.screen}>
      <ScrollScreen
        ref={scrollRef}
        contentContainerStyle={styles.content}
        {...(onScroll ? { onScroll, onMomentumScrollEnd: onScroll, onScrollEndDrag: onScroll, scrollEventThrottle: 32 } : {})}
      >
        {/* Keyed by text size: text measured at one Dynamic Type size keeps that height when the
            size changes while the app is open, so the content is laid out afresh.
            shortcut: a remount reloads every card's data and replays the fill animations, acceptable
            for a setting changed about once; upgrade to re-measuring only the stale text if any
            card gains state worth keeping (an open editor). */}
        <Fragment key={fontScale}>{children}</Fragment>
      </ScrollScreen>
      <DayHeader
        key={fontScale}
        day={day}
        {...(marked ? { marked } : {})}
        {...(markedLabel ? { markedLabel } : {})}
        {...(markColor ? { markColor } : {})}
        {...(restDays ? { restDays } : {})}
        {...(title ? { title } : {})}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'column-reverse' },
  bar: { paddingHorizontal: layout.screen, paddingVertical: space.xs },
  content: { paddingHorizontal: layout.screen, paddingTop: layout.top, paddingBottom: layout.screen + ADD_MENU_CLEARANCE },
})
