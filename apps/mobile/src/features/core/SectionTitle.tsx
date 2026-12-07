import { Platform, Pressable, StyleSheet, View } from 'react-native'
import { layout } from '../../theme/tokens'
import { Text } from '../../ui/Text'

const IOS = Platform.OS === 'ios'

/**
 * A section heading on a tab page, with an optional trailing text action ("Show All").
 * `first` is for the heading at the top of the page: the page's own top padding is its gap.
 */
export function SectionTitle({
  title,
  action,
  first = false,
}: {
  title: string
  action?: { label: string; onPress: () => void }
  first?: boolean
}) {
  return (
    <View style={[styles.row, first && styles.first]}>
      <Text variant="title3" weight={IOS ? '700' : '500'} accessibilityRole="header">
        {title}
      </Text>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          accessibilityLabel={`${action.label}, ${title}`}
          hitSlop={10}
          style={({ pressed }) => (pressed ? styles.pressed : null)}
        >
          <Text variant="body" tone="tint">
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: layout.sectionGap,
    marginBottom: layout.titleGap,
    paddingHorizontal: layout.titleInset,
  },
  first: { marginTop: 0 },
  pressed: { opacity: 0.4 },
})
