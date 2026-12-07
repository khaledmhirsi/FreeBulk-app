import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useTheme } from '../theme/ThemeProvider'
import type {
  FormButtonProps,
  FormCustomProps,
  FormNoteProps,
  FormPickerProps,
  FormProgressProps,
  FormProps,
  FormRowProps,
  FormSectionProps,
  FormTextFieldProps,
  FormToggleProps,
  FormValueProps,
} from './Form.types'
import { LIST_INSET, ListItem, ListRow, ListSection } from './List'
import { MenuPicker } from './MenuPicker'
import { Segmented } from './Segmented'
import { Switch } from './Switch'
import { Text } from './Text'
import { typeScale } from './typography'

export type * from './Form.types'

/**
 * Android (and the type source for every platform): a Material 3 settings
 * list. iOS uses `Form.ios.tsx`, a real SwiftUI Form, behind the same API.
 */
export function Form({ children, testID }: FormProps) {
  const theme = useTheme()
  return (
    <ScrollView
      testID={testID}
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingBottom: 32 }}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
    >
      {children}
    </ScrollView>
  )
}

export function FormSection({ title, footer, children }: FormSectionProps) {
  return (
    <ListSection {...(title ? { title } : {})} {...(footer ? { footer } : {})}>
      {children}
    </ListSection>
  )
}

export function FormRow({ label, subtitle, value, icon, iconColor, onPress, chevron, disabled, accessibilityHint }: FormRowProps) {
  return (
    <ListRow
      title={label}
      {...(subtitle ? { subtitle } : {})}
      {...(value ? { value } : {})}
      {...(icon ? { icon } : {})}
      {...(iconColor ? { iconColor } : {})}
      {...(onPress ? { onPress } : {})}
      {...(chevron === false ? { accessory: 'none' as const } : {})}
      {...(disabled ? { disabled } : {})}
      {...(accessibilityHint ? { accessibilityHint } : {})}
    />
  )
}

export function FormToggle({ label, subtitle, value, onValueChange, disabled, icon, iconColor }: FormToggleProps) {
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      {...(subtitle ? { accessibilityHint: subtitle } : {})}
    >
      <ListRow
        title={label}
        {...(subtitle ? { subtitle } : {})}
        {...(icon ? { icon } : {})}
        {...(iconColor ? { iconColor } : {})}
        {...(disabled ? { disabled } : {})}
        accessory={<Switch value={value} onValueChange={onValueChange} disabled={disabled} decorative />}
      />
    </Pressable>
  )
}

export function FormPicker<T extends string>({ label, options, value, onChange, variant = 'menu', icon, iconColor }: FormPickerProps<T>) {
  if (variant === 'segmented') {
    return (
      <ListItem>
        <Text variant="subheadline" tone="secondary" style={{ marginBottom: 8 }}>
          {label}
        </Text>
        <Segmented options={options} value={value} onChange={onChange} />
      </ListItem>
    )
  }
  if (variant === 'inline') {
    return (
      <View accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => (
          <ListRow
            key={o.value}
            title={o.label}
            {...(o.subtitle ? { subtitle: o.subtitle } : {})}
            accessory={o.value === value ? 'check' : 'none'}
            accessibilityRole="radio"
            selected={o.value === value}
            onPress={() => {
              if (o.value !== value) onChange(o.value)
            }}
          />
        ))}
      </View>
    )
  }
  return (
    <ListRow
      title={label}
      {...(icon ? { icon } : {})}
      {...(iconColor ? { iconColor } : {})}
      accessory={<MenuPicker options={options} value={value} onChange={onChange} accessibilityLabel={label} />}
    />
  )
}

export function FormTextField({
  label,
  defaultValue,
  onChangeText,
  placeholder,
  unit,
  keyboard = 'default',
  autoFocus,
  multiline,
}: FormTextFieldProps) {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  return (
    <ListItem>
      <Text variant="caption1" color={focused ? theme.tint : theme.textMuted}>
        {label}
      </Text>
      <View style={styles.fieldRow}>
        <TextInput
          defaultValue={defaultValue}
          onChangeText={onChangeText}
          {...(placeholder ? { placeholder } : {})}
          placeholderTextColor={theme.textFaint}
          keyboardType={keyboard === 'number' ? 'number-pad' : keyboard === 'decimal' ? 'decimal-pad' : 'default'}
          {...(autoFocus ? { autoFocus } : {})}
          multiline={multiline}
          accessibilityLabel={unit ? `${label} in ${unit}` : label}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            typeScale.body,
            styles.input,
            { color: theme.text, borderBottomColor: focused ? theme.tint : theme.border },
            multiline && { minHeight: 88, textAlignVertical: 'top' },
          ]}
        />
        {unit ? (
          <Text variant="body" tone="secondary">
            {unit}
          </Text>
        ) : null}
      </View>
    </ListItem>
  )
}

export function FormButton({ label, onPress, role = 'default', disabled, icon }: FormButtonProps) {
  return (
    <ListRow
      title={label}
      onPress={onPress}
      {...(icon ? { icon } : {})}
      {...(role === 'destructive' ? { destructive: true } : { action: true })}
      {...(disabled ? { disabled } : {})}
    />
  )
}

export function FormValue({ label, value, strong }: FormValueProps) {
  const theme = useTheme()
  return (
    <ListRow
      title={label}
      accessory={
        <Text variant="body" weight={strong ? '600' : undefined} color={strong ? theme.text : theme.textMuted}>
          {value}
        </Text>
      }
    />
  )
}

export function FormNote({ children, tone = 'secondary' }: FormNoteProps) {
  return (
    <ListItem>
      <Text variant="footnote" tone={tone}>
        {children}
      </Text>
    </ListItem>
  )
}

export function FormCustom({ children }: FormCustomProps) {
  return <ListItem>{children}</ListItem>
}

export function FormProgress({ label }: FormProgressProps) {
  const theme = useTheme()
  return (
    <ListItem style={styles.progress}>
      <ActivityIndicator color={theme.tint} />
      {label ? (
        <Text variant="body" tone="secondary">
          {label}
        </Text>
      ) : null}
    </ListItem>
  )
}

const styles = StyleSheet.create({
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    paddingVertical: 8,
    borderBottomWidth: 1,
    minHeight: 44,
  },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: LIST_INSET },
})
