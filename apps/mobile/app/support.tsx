import { router, Stack, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Linking } from 'react-native'
import { ocrStatusText } from '../src/ocr/ocr-core'
import { lastOcrStatus } from '../src/ocr/ocr'
import { lookupOutcomeText } from '../src/scan/lookup-core'
import { lastLookupOutcome } from '../src/scan/store'
import { useTheme } from '../src/theme/ThemeProvider'
import { ListRow, ListSection } from '../src/ui/List'
import { tabStackOptions } from '../src/ui/navigation'
import { ScrollScreen } from '../src/ui/ScrollScreen'

const RESOURCES = [
  { name: 'Find a Helpline', where: 'International · helplines by country', url: 'https://findahelpline.com' },
  { name: 'ANAD', where: 'United States · National Association of Anorexia Nervosa and Associated Disorders', url: 'https://anad.org' },
  { name: 'NEDA', where: 'United States · National Eating Disorders Association', url: 'https://www.nationaleatingdisorders.org' },
  { name: 'Beat', where: 'United Kingdom · eating disorder charity', url: 'https://www.beateatingdisorders.org.uk' },
] as const

/**
 * Support: that tracking is optional, and where to find
 * eating-disorder help. Plain links and no medical claims.
 */
export default function Support() {
  const theme = useTheme()
  // Plain module state, so read it again each time the screen is shown.
  const [diag, setDiag] = useState({ ocr: '', lookup: '' })
  useFocusEffect(
    useCallback(() => setDiag({ ocr: ocrStatusText(lastOcrStatus()), lookup: lookupOutcomeText(lastLookupOutcome()) }), []),
  )
  return (
    <>
      {/* Sets its own header, so the route needs no entry in the root layout. */}
      <Stack.Screen options={{ ...tabStackOptions(theme), headerLargeTitleEnabled: false, headerShown: true, title: 'Support' }} />
      <ScrollScreen>
        <ListSection title="Tracking Is Not for Everyone">
          <ListRow
            title="A Tool, Not a Test"
            subtitle="Counting helps some people and makes eating harder for others. If logging leaves you anxious, guilty or preoccupied with food, it is okay to log less or to stop."
          />
          <ListRow
            title="Signs of Under-Fuelling"
            subtitle="A short lesson in Learn on what eating too little for your training looks like."
            icon="sparkles"
            iconColor={theme.indigo}
            // Learn shows the whole path instead if this lesson is not open yet.
            onPress={() => router.push({ pathname: '/learn', params: { lesson: 'under-fuelling' } })}
          />
        </ListSection>

        <ListSection
          title="Eating-Disorder Support"
          footer="These open in your browser. FreeBulk is not a medical service and cannot give medical advice. If you are in immediate danger, call your local emergency number."
        >
          {RESOURCES.map((r) => (
            <ListRow
              key={r.url}
              title={r.name}
              subtitle={r.where}
              icon="link"
              iconColor={theme.neutral}
              accessibilityRole="link"
              accessibilityHint="Opens in your browser"
              onPress={() => void Linking.openURL(r.url)}
            />
          ))}
        </ListSection>

        <ListSection title="Scan Diagnostics" footer="Shows only whether these steps ran. Never the photo or its text.">
          <ListRow title="Text Reading on This Phone" subtitle={diag.ocr} />
          <ListRow title="Last Brand Lookup" subtitle={diag.lookup} />
        </ListSection>
      </ScrollScreen>
    </>
  )
}
