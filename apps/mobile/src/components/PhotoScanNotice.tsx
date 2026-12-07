import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Button } from '../ui/Button'
import { Notice } from '../ui/Notice'

/**
 * Every "set up photo scan" prompt in the app: one wording, one way to
 * /provider-settings. `reason` is the one sentence that differs: why this screen asks.
 * Without it the notice is one short line, for the camera, where it sits over the live video.
 */
export function PhotoScanNotice({ reason }: { reason?: string }) {
  return (
    <View style={styles.box}>
      <Notice icon="key" title="Photo Scan Uses Your AI Key">
        {`${reason ? `${reason} ` : ''}Search and Quick Add work with no key.`}
      </Notice>
      <Button title="Set Up Photo Scan" variant="secondary" onPress={() => router.push('/provider-settings')} block />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { gap: 10 },
})
