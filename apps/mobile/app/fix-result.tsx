import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import { fixScan } from '../src/scan/orchestrator'
import { useTheme } from '../src/theme/ThemeProvider'
import { Notice } from '../src/ui/Notice'
import { ScrollScreen } from '../src/ui/ScrollScreen'
import { SheetActions } from '../src/ui/SheetActions'
import { typeScale } from '../src/ui/typography'

/**
 * Fix Result — describe what's wrong in a sentence. Only what you mention
 * changes; every edit you already made stays put (the orchestrator seeds the
 * re-analysis with the current rows).
 */
export default function FixResult() {
  const theme = useTheme()
  const [text, setText] = useState('')
  const note = text.trim()
  // A ref, not state: a second tap before the sheet is gone would call back() again and close Review too.
  const sent = useRef(false)

  return (
    <>
      <SheetActions
        cancel={{ label: 'Cancel', onPress: () => router.back() }}
        confirm={{
          label: 'Update',
          disabled: !note,
          onPress: () => {
            if (!note || sent.current) return
            sent.current = true
            router.back()
            void fixScan(note)
          },
        }}
      />
      <ScrollScreen contentContainerStyle={styles.content}>
        <View style={[styles.field, { backgroundColor: theme.bgElevated }]}>
          <TextInput
            autoFocus
            multiline
            placeholder="Describe what needs to be fixed"
            placeholderTextColor={theme.textFaint}
            value={text}
            onChangeText={setText}
            accessibilityLabel="What needs to be fixed"
            style={[typeScale.body, styles.input, { color: theme.text }]}
          />
        </View>
        <Notice tone="neutral" icon="pencil" style={{ marginTop: 16 }}>
          Example: The wrap is missing the chicken and avocado. Only what you mention gets changed. Your other edits
          stay put.
        </Notice>
      </ScrollScreen>
    </>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 12 },
  field: { borderRadius: 16, padding: 14 },
  input: { minHeight: 120, textAlignVertical: 'top' },
})
