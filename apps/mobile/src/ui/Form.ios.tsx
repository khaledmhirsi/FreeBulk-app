import {
  Button,
  Form as SUIForm,
  HStack,
  Host,
  Image,
  LabeledContent,
  Picker,
  ProgressView,
  RNHostView,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
  VStack,
} from '@expo/ui/swift-ui'
import {
  accessibilityHint as a11yHint,
  background,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  keyboardType,
  labelsHidden,
  multilineTextAlignment,
  pickerStyle,
  scrollEdgeEffectStyle,
  shapes,
  tag,
} from '@expo/ui/swift-ui/modifiers'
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
import { symbolFor, type IconName, type SymbolName } from './Icon'
import { useLargeText } from './useLargeText'

export type * from './Form.types'

/**
 * iOS: a real SwiftUI `Form` — inset-grouped rows, system separators, row
 * highlight, Dynamic Type and VoiceOver all come from SwiftUI itself.
 */
export function Form({ children }: FormProps) {
  const theme = useTheme()
  return (
    <Host style={{ flex: 1 }} useViewportSizeMeasurement colorScheme={theme.isDark ? 'dark' : 'light'}>
      <SUIForm modifiers={[scrollEdgeEffectStyle('soft', 'top')]}>{children}</SUIForm>
    </Host>
  )
}

export function FormSection({ title, footer, children }: FormSectionProps) {
  return (
    <Section {...(title ? { title } : {})} {...(footer ? { footer: <Text>{footer}</Text> } : {})}>
      {children}
    </Section>
  )
}

function IconTile({ name, color }: { name: IconName; color: FormRowProps['iconColor'] }) {
  const theme = useTheme()
  const sf = symbolFor(name as SymbolName)?.ios
  if (!sf) return null
  return (
    <Image
      systemName={sf}
      size={15}
      color="white"
      modifiers={[
        frame({ width: 29, height: 29 }),
        background(color ?? theme.tint, shapes.roundedRectangle({ cornerRadius: 7, roundedCornerStyle: 'continuous' })),
      ]}
    />
  )
}

function RowLabel({ label, subtitle, icon, iconColor }: Pick<FormRowProps, 'label' | 'subtitle' | 'icon' | 'iconColor'>) {
  return (
    <HStack spacing={12}>
      {icon ? <IconTile name={icon} color={iconColor} /> : null}
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[foregroundStyle('primary')]}>{label}</Text>
        {subtitle ? (
          <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle('secondary')]}>{subtitle}</Text>
        ) : null}
      </VStack>
    </HStack>
  )
}

export function FormRow({ label, subtitle, value, icon, iconColor, onPress, chevron, disabled, accessibilityHint }: FormRowProps) {
  const theme = useTheme()
  const showChevron = chevron ?? !!onPress
  // At accessibility sizes the value moves under the label, as Settings does,
  // instead of squeezing the label into a column a few letters wide.
  const large = useLargeText()
  const content = (
    <HStack spacing={8}>
      {large ? (
        <VStack alignment="leading" spacing={4}>
          <RowLabel label={label} {...(subtitle ? { subtitle } : {})} {...(icon ? { icon } : {})} iconColor={iconColor} />
          {value ? <Text modifiers={[foregroundStyle('secondary')]}>{value}</Text> : null}
        </VStack>
      ) : (
        <RowLabel label={label} {...(subtitle ? { subtitle } : {})} {...(icon ? { icon } : {})} iconColor={iconColor} />
      )}
      <Spacer />
      {value && !large ? <Text modifiers={[foregroundStyle('secondary'), multilineTextAlignment('trailing')]}>{value}</Text> : null}
      {showChevron ? (
        <Image
          systemName="chevron.right"
          size={13}
          color={theme.textFaint}
          modifiers={[foregroundStyle(theme.textFaint), font({ weight: 'semibold', size: 13 })]}
        />
      ) : null}
    </HStack>
  )
  if (!onPress) return content
  return (
    <Button onPress={onPress} modifiers={[disabledModifier(!!disabled), ...(accessibilityHint ? [a11yHint(accessibilityHint)] : [])]}>
      {content}
    </Button>
  )
}

export function FormToggle({ label, subtitle, value, onValueChange, disabled, icon, iconColor }: FormToggleProps) {
  return (
    <Toggle isOn={value} onIsOnChange={onValueChange} modifiers={[disabledModifier(!!disabled)]}>
      <RowLabel label={label} {...(subtitle ? { subtitle } : {})} {...(icon ? { icon } : {})} iconColor={iconColor} />
    </Toggle>
  )
}

export function FormPicker<T extends string>({ label, options, value, onChange, variant = 'menu' }: FormPickerProps<T>) {
  return (
    <Picker<string>
      label={label}
      selection={value}
      onSelectionChange={(v) => {
        const next = options.find((o) => o.value === v)
        if (next && next.value !== value) onChange(next.value)
      }}
      // An inline picker sits under its own section header; showing the label
      // again as a row would say the same word twice.
      modifiers={variant === 'inline' ? [pickerStyle(variant), labelsHidden()] : [pickerStyle(variant)]}
    >
      {options.map((o) =>
        o.subtitle ? (
          <VStack key={o.value} alignment="leading" spacing={2} modifiers={[tag(o.value)]}>
            <Text>{o.label}</Text>
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle('secondary')]}>{o.subtitle}</Text>
          </VStack>
        ) : (
          <Text key={o.value} modifiers={[tag(o.value)]}>
            {o.label}
          </Text>
        ),
      )}
    </Picker>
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
  const text = useNativeState(defaultValue ?? '')
  const kb = keyboard === 'number' ? 'numeric' : keyboard === 'decimal' ? 'decimal-pad' : 'default'
  // `autoFocus` is SwiftUI's own (focus in onAppear). On iOS 26 it reliably
  // focuses the multi-line field; a single-line field inside LabeledContent on
  // a pushed screen or sheet may stay unfocused until tapped. Programmatic
  // `focus()` after the transition was tried and did not help.
  if (multiline) {
    return (
      <TextField
        text={text}
        axis="vertical"
        {...(placeholder ? { placeholder } : {})}
        {...(autoFocus ? { autoFocus } : {})}
        onTextChange={onChangeText}
        modifiers={[keyboardType(kb)]}
      />
    )
  }
  return (
    <LabeledContent label={label}>
      <HStack spacing={6}>
        <TextField
          text={text}
          {...(placeholder ? { placeholder } : {})}
          {...(autoFocus ? { autoFocus } : {})}
          onTextChange={onChangeText}
          modifiers={[keyboardType(kb), multilineTextAlignment('trailing')]}
        />
        {unit ? <Text modifiers={[foregroundStyle('secondary')]}>{unit}</Text> : null}
      </HStack>
    </LabeledContent>
  )
}

export function FormButton({ label, onPress, role = 'default', disabled, icon }: FormButtonProps) {
  const sf = icon ? symbolFor(icon as SymbolName)?.ios : undefined
  return (
    <Button
      label={label}
      {...(sf ? { systemImage: sf } : {})}
      role={role}
      onPress={onPress}
      modifiers={[disabledModifier(!!disabled)]}
    />
  )
}

export function FormValue({ label, value, strong }: FormValueProps) {
  return (
    <LabeledContent label={label}>
      <Text modifiers={strong ? [font({ weight: 'semibold' }), foregroundStyle('primary')] : [foregroundStyle('secondary')]}>
        {value}
      </Text>
    </LabeledContent>
  )
}

export function FormNote({ children, tone = 'secondary' }: FormNoteProps) {
  const theme = useTheme()
  const color = tone === 'uncertain' ? theme.uncertain : tone === 'safety' ? theme.safety : undefined
  return (
    <Text modifiers={[font({ textStyle: 'footnote' }), foregroundStyle(color ?? 'secondary')]}>{children}</Text>
  )
}

export function FormCustom({ children }: FormCustomProps) {
  return <RNHostView matchContents={{ vertical: true }}>{children}</RNHostView>
}

export function FormProgress({ label }: FormProgressProps) {
  return (
    <HStack spacing={10}>
      <ProgressView />
      {label ? <Text modifiers={[foregroundStyle('secondary')]}>{label}</Text> : null}
    </HStack>
  )
}
