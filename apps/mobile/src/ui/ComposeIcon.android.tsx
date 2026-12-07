import { Icon } from '@expo/ui/jetpack-compose'
import type { ColorValue } from 'react-native'
import type { ControlIconName } from './Icon'

/**
 * Material Symbols as Android vectors, for an icon INSIDE a Jetpack Compose control (a button, a
 * FAB, a menu row). A React Native icon hosted there swallows the control's taps, and a typed
 * character is not an icon. A new vector: scripts/material-icon-xml.py.
 */
const SOURCES: Record<ControlIconName | 'dropDown', number> = {
  add: require('../../assets/icons/add.xml'),
  plus: require('../../assets/icons/add.xml'),
  minus: require('../../assets/icons/remove.xml'),
  check: require('../../assets/icons/check.xml'),
  close: require('../../assets/icons/close.xml'),
  ellipsis: require('../../assets/icons/more_horiz.xml'),
  export: require('../../assets/icons/ios_share.xml'),
  search: require('../../assets/icons/search.xml'),
  camera: require('../../assets/icons/photo_camera.xml'),
  link: require('../../assets/icons/open_in_new.xml'),
  water: require('../../assets/icons/water_drop.xml'),
  bolt: require('../../assets/icons/bolt.xml'),
  food: require('../../assets/icons/restaurant.xml'),
  pencil: require('../../assets/icons/edit.xml'),
  run: require('../../assets/icons/directions_run.xml'),
  scale: require('../../assets/icons/monitor_weight.xml'),
  bed: require('../../assets/icons/bed.xml'),
  dropDown: require('../../assets/icons/arrow_drop_down.xml'),
}

/** Without `tint` the icon takes the control's own content colour. */
export function ComposeIcon({ name, size = 24, tint }: { name: ControlIconName | 'dropDown'; size?: number; tint?: ColorValue }) {
  return <Icon source={SOURCES[name]} size={size} {...(tint ? { tint } : {})} />
}
