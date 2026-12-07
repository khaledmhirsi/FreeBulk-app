import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { healthCopy } from '../src/health/store'
import { useTheme } from '../src/theme/ThemeProvider'
import { ListRow, ListSection } from '../src/ui/List'
import { tabStackOptions } from '../src/ui/navigation'
import { ScrollScreen } from '../src/ui/ScrollScreen'

const IOS = Platform.OS === 'ios'

/**
 * Privacy: the same facts as docs/PRIVACY.md, offline. Every line here must stay
 * true of the code; change both when a data flow changes.
 */
export default function Privacy() {
  const theme = useTheme()
  return (
    <>
      {/* Sets its own header, so the route needs no entry in the root layout. */}
      <Stack.Screen options={{ ...tabStackOptions(theme), headerLargeTitleEnabled: false, headerShown: true, title: 'Privacy' }} />
      <ScrollScreen>
        <ListSection
          title="The Short Version"
          footer="No account. No subscription. No FreeBulk server. No ads, no tracking, and no analytics of our own."
        >
          <ListRow
            title="Your Log Stays on This Phone"
            subtitle="Photos and text you ask the AI to read go to the AI provider you choose. Google’s ML Kit, which reads text in photos on the phone, sends Google usage and diagnostic data. Nothing else leaves this phone unless you share or save it yourself."
            icon="lock"
            iconColor={theme.neutral}
          />
        </ListSection>

        <ListSection
          title="Sent to Your AI Provider"
          footer="Only when you use an AI feature, sent straight from this phone with your own key. That provider's terms apply to what it receives."
        >
          <ListRow title="Photos" subtitle="Meal and nutrition label photos you scan." />
          <ListRow title="Text in Photos" subtitle="Text the phone reads from a scan photo, with Google’s ML Kit built into the app. It is sent with that photo. ML Kit also sends Google usage and diagnostic data, such as device model and app version." />
          <ListRow title="Text" subtitle="What you type or dictate to describe a meal, fix a result or describe a workout." />
          <ListRow title="Body Weight" subtitle="Your latest logged weight, with a workout description, to estimate calories burned." />
          <ListRow
            title="Web Lookups"
            subtitle="Food names, brands and text read from a photo, which the provider searches the web for to find published nutrition facts."
          />
        </ListSection>

        <ListSection
          title="Stored on This Phone"
          footer={
            IOS
              ? 'If your iPhone backs up to iCloud or a computer, iOS includes FreeBulk’s data in that backup, as it does for every app. API keys are not included.'
              : 'Android system backup is turned off for FreeBulk.'
          }
        >
          <ListRow title="Your Log" subtitle="Meals, weights, workouts, goals, habits and settings, in a database inside the app." />
          <ListRow title="Meal Photos" subtitle="Kept in the app’s own folder." />
          <ListRow
            title="Photo Library"
            subtitle="A scan photo is copied to your photo library only when you tap Save to Photos or turn on Save Scan Photos to Photos. An image you share goes wherever you send it."
          />
          <ListRow
            title="API Keys"
            subtitle={`In the ${IOS ? 'Keychain' : 'Android Keystore'}, for this device only. A key is sent only to its own provider.`}
          />
        </ListSection>

        {healthCopy ? (
          <ListSection title={healthCopy.name}>
            <ListRow title="Reads" subtitle={healthCopy.privacyReads} />
            <ListRow title="Writes" subtitle={healthCopy.privacyWrites} />
          </ListSection>
        ) : null}
        <ListSection title="Backups" footer="Anyone who has the file can read it. Keep it somewhere you trust.">
          <ListRow
            title="A File You Control"
            subtitle="Back Up writes one plain JSON file with your log, goals, habits and settings. It has no API keys, no photos and no Health access."
          />
        </ListSection>

        <ListSection title="Age">
          <ListRow title="13 and Over" subtitle="FreeBulk is for people aged 13 or older." />
        </ListSection>

        <ListSection
          title="Delete Everything"
          footer="Anything you already sent to your AI provider is held under that provider’s terms. Ask the provider to delete it."
        >
          <ListRow
            title="Erase All Data and Start Over"
            subtitle={`In Profile. Deletes everything FreeBulk stored on this phone, including saved API keys. Photos you saved to your photo library stay there and are deleted in the Photos app. Erase here first: uninstalling alone leaves ${healthCopy?.eraseLeftovers ?? 'the saved API key on the device'}.`}
          />
        </ListSection>

        <ListSection title="Links">
          <ListRow
            title="Links You Tap"
            subtitle="Studies, support resources and provider pages open in your browser, which then talks to that website."
          />
        </ListSection>
      </ScrollScreen>
    </>
  )
}
