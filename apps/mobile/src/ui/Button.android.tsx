import {
  Button as M3Button,
  FilledTonalButton,
  Host,
  Spacer,
  Text,
  TextButton,
} from '@expo/ui/jetpack-compose'
import { fillMaxWidth, height, semantics, width } from '@expo/ui/jetpack-compose/modifiers'
import { useTheme } from '../theme/ThemeProvider'
import type { ButtonProps } from './Button'
import { ComposeIcon } from './ComposeIcon.android'

export type { ButtonProps, ButtonVariant } from './Button'

/** Android: Material 3 filled / tonal / text buttons. */
export function Button({ title, onPress, variant = 'primary', disabled, icon, block, size, accessibilityLabel, tint, labelColor, style }: ButtonProps) {
  const theme = useTheme()
  const modifiers = [
    ...(block ? [fillMaxWidth(), height(size === 'small' ? 40 : 56)] : []),
    ...(accessibilityLabel ? [semantics({ contentDescription: accessibilityLabel })] : []),
  ]
  // A button's content is a Compose row: a leading 18 dp icon and Material's 8 dp gap. The icon takes the button's content colour.
  const content = (
    <>
      {icon ? <ComposeIcon name={icon} size={18} /> : null}
      {icon ? <Spacer modifiers={[width(8)]} /> : null}
      <Text>{title}</Text>
    </>
  )
  return (
    <Host
      matchContents={block ? { vertical: true } : true}
      style={[block ? { alignSelf: 'stretch' } : null, style]}
    >
      {variant === 'primary' ? (
        <M3Button
          onClick={onPress}
          enabled={!disabled}
          modifiers={modifiers}
          {...(tint ? { colors: { containerColor: tint, contentColor: labelColor ?? theme.onTint } } : {})}
        >
          {content}
        </M3Button>
      ) : variant === 'secondary' ? (
        <FilledTonalButton onClick={onPress} enabled={!disabled} modifiers={modifiers} {...(tint ? { colors: { contentColor: tint } } : {})}>
          {content}
        </FilledTonalButton>
      ) : (
        <TextButton
          onClick={onPress}
          enabled={!disabled}
          modifiers={modifiers}
          {...(variant === 'destructive' ? { colors: { contentColor: theme.safety } } : tint ? { colors: { contentColor: tint } } : {})}
        >
          {content}
        </TextButton>
      )}
    </Host>
  )
}
