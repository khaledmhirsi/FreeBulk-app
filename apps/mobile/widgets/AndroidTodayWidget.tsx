import { FlexWidget, TextWidget, type HexColor, type WidgetTaskHandlerProps } from 'react-native-android-widget'
import { androidTodayView } from '../src/widgets/android-core'
import { getTodayTimeline, type WidgetBlock } from '../src/widgets/snapshot'
import { brandDark, brandLight, type BrandColors } from '../src/theme/tokens'

/** Must match the `react-native-android-widget` plugin entry in app.config.ts. */
export const ANDROID_WIDGET_NAME = 'FreeBulkToday'

const hex = (c: string) => c as HexColor

function Bar({ fraction, fill, track }: { fraction: number; fill: string; track: string }) {
  // Weights of 0 are dropped by the library, so the ends are drawn as one colour.
  const done = Math.round(fraction * 100)
  return (
    <FlexWidget style={{ flexDirection: 'row', width: 'match_parent', height: 4, borderRadius: 2, backgroundColor: hex(track) }}>
      {done > 0 ? <FlexWidget style={{ flex: done, height: 4, borderRadius: 2, backgroundColor: hex(fill) }} /> : null}
      {done < 100 ? <FlexWidget style={{ flex: 100 - done, height: 4 }} /> : null}
    </FlexWidget>
  )
}

function Block({ block, color, b }: { block: WidgetBlock; color: string; b: BrandColors }) {
  return (
    <FlexWidget style={{ flex: 1, flexDirection: 'column' }}>
      <TextWidget text={block.value} maxLines={1} style={{ fontSize: 28, fontWeight: 'bold', color: hex(b.ink) }} />
      <TextWidget
        text={block.caption}
        maxLines={1}
        truncate="END"
        style={{ fontSize: 12, fontWeight: '500', color: hex(block.reached ? color : b.inkMuted), marginBottom: 4 }}
      />
      <Bar fraction={block.fraction} fill={color} track={b.track} />
    </FlexWidget>
  )
}

/** The whole widget in one palette. Tap anywhere opens the app. */
function TodayLayout({ view, b }: { view: ReturnType<typeof androidTodayView>; b: BrandColors }) {
  const root = {
    width: 'match_parent' as const,
    height: 'match_parent' as const,
    padding: 16,
    borderRadius: 22,
    backgroundColor: hex(b.card),
  }
  if (view.kind === 'message') {
    return (
      <FlexWidget clickAction="OPEN_APP" accessibilityLabel={view.text} style={{ ...root, flexDirection: 'column', justifyContent: 'center' }}>
        <TextWidget text="FreeBulk" style={{ fontSize: 13, fontWeight: '600', color: hex(b.protein), marginBottom: 6 }} />
        <TextWidget text={view.text} maxLines={2} style={{ fontSize: 15, fontWeight: '600', color: hex(b.ink) }} />
      </FlexWidget>
    )
  }
  const tone = (t: 'protein' | 'nutrition') => (t === 'protein' ? b.protein : b.nutrition)
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      accessibilityLabel={`${view.first.block.line}. ${view.second.block.line}. ${view.next}`}
      style={{ ...root, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'row', width: 'match_parent', flexGap: 16 }}>
        <Block block={view.first.block} color={tone(view.first.tone)} b={b} />
        <Block block={view.second.block} color={tone(view.second.tone)} b={b} />
      </FlexWidget>
      <FlexWidget style={{ flexDirection: 'row', width: 'match_parent' }}>
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget text={view.macros} maxLines={1} truncate="END" style={{ fontSize: 12, color: hex(b.inkMuted) }} />
        </FlexWidget>
        {view.pending ? (
          <TextWidget text={view.pending} maxLines={1} style={{ fontSize: 11, fontWeight: '600', color: hex(b.uncertain) }} />
        ) : null}
      </FlexWidget>
      {view.next ? (
        <TextWidget text={view.next} maxLines={1} truncate="END" style={{ fontSize: 12, fontWeight: '600', color: hex(b.protein) }} />
      ) : null}
    </FlexWidget>
  )
}

/**
 * Reads today's snapshot from SQLite at render time, so the widget is right for
 * the current local day even when the app is not running. Never throws: a
 * widget that cannot read the log shows a neutral line instead.
 */
export async function renderAndroidToday() {
  let snapshot = null
  try {
    snapshot = (await getTodayTimeline())[0]?.snapshot ?? null
  } catch {
    // No database yet, or it is mid-migration: show the neutral state.
  }
  const view = androidTodayView(snapshot)
  return { light: <TodayLayout view={view} b={brandLight} />, dark: <TodayLayout view={view} b={brandDark} /> }
}

/** Headless task the library runs on add, resize and the 30-minute update. OPEN_APP taps are handled natively. */
export async function androidWidgetTaskHandler({ widgetAction, renderWidget }: WidgetTaskHandlerProps): Promise<void> {
  if (widgetAction === 'WIDGET_DELETED' || widgetAction === 'WIDGET_CLICK') return
  renderWidget(await renderAndroidToday())
}
