import type { ReactElement, ReactNode } from 'react'
import type { ColorValue } from 'react-native'
import type { IconName } from './Icon'

/**
 * One settings-form vocabulary, two native implementations:
 *   iOS     → SwiftUI `Form` / `Section` / `Toggle` / `Picker` / `TextField` (`Form.ios.tsx`)
 *   Android → Material 3 grouped list on RN (`Form.tsx`)
 *
 * A `Form` may only contain `FormSection`s, and a section only the row
 * components below — on iOS every one of them is a real SwiftUI view.
 */

export interface FormProps {
  children: ReactNode
  /** Rendered above the first section (e.g. an explanatory card). Plain text only on iOS. */
  testID?: string
}

export interface FormSectionProps {
  title?: string
  footer?: string
  children: ReactNode
}

export interface FormRowProps {
  label: string
  /** Secondary line under the label. */
  subtitle?: string
  /** Trailing value text. */
  value?: string
  icon?: IconName
  /** Settings-style coloured icon tile on iOS; icon tint on Android. */
  iconColor?: ColorValue
  onPress?: () => void
  /** Show the disclosure chevron (default: true when `onPress` is set). */
  chevron?: boolean
  disabled?: boolean
  accessibilityHint?: string
}

export interface FormToggleProps {
  label: string
  subtitle?: string
  value: boolean
  onValueChange: (value: boolean) => void
  disabled?: boolean
  icon?: IconName
  iconColor?: ColorValue
}

export interface FormPickerOption<T extends string> {
  value: T
  label: string
  /** Shown under the option in the inline (checkmark list) style. */
  subtitle?: string
}

export interface FormPickerProps<T extends string> {
  label: string
  options: ReadonlyArray<FormPickerOption<T>>
  value: T
  onChange: (value: T) => void
  /** menu: a pop-up menu in one row. inline: a checkmark list. segmented: segmented control. */
  variant?: 'menu' | 'inline' | 'segmented'
  icon?: IconName
  iconColor?: ColorValue
}

export interface FormTextFieldProps {
  label: string
  /** Initial value. The field owns its text after mount; remount with a new `key` to reset it. */
  defaultValue?: string
  onChangeText: (text: string) => void
  placeholder?: string
  /** Unit shown after the value (kcal, g, kg). */
  unit?: string
  keyboard?: 'default' | 'number' | 'decimal'
  autoFocus?: boolean
  multiline?: boolean
}

export interface FormButtonProps {
  label: string
  onPress: () => void
  role?: 'default' | 'destructive'
  disabled?: boolean
  icon?: IconName
}

export interface FormValueProps {
  label: string
  value: string
  /** Emphasise the value (totals). */
  strong?: boolean
}

export interface FormNoteProps {
  /** Plain paragraph inside a row. */
  children: string
  tone?: 'secondary' | 'uncertain' | 'safety'
}

export interface FormCustomProps {
  /** Arbitrary RN content in a row. iOS hosts it through RNHostView. */
  children: ReactElement
}

export interface FormProgressProps {
  label?: string
}
