import { areaColor, onArea, type Area } from '../theme/area'
import { useTheme } from '../theme/ThemeProvider'
import { Button } from './Button'
import type { ControlIconName } from './Icon'

export interface BigButtonProps {
  title: string
  onPress: () => void
  area: Area
  icon?: ControlIconName
  disabled?: boolean
}

/** The screen's main action: a full-width native prominent button filled with the area colour. */
export function BigButton({ title, onPress, area, icon, disabled }: BigButtonProps) {
  const theme = useTheme()
  return (
    <Button
      title={title}
      onPress={onPress}
      variant="primary"
      size="large"
      block
      tint={areaColor(theme, area)}
      labelColor={onArea(theme, area)}
      {...(icon ? { icon } : {})}
      disabled={!!disabled}
    />
  )
}
