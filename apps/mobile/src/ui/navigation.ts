import { DarkTheme, DefaultTheme, type NativeStackNavigationOptions } from 'expo-router'
import { Platform } from 'react-native'
import { IOS_PRE_GLASS } from '../theme/tokens'
import type { Theme } from '../theme/types'

const IOS = Platform.OS === 'ios'

/**
 * A transparent bar relies on iOS 26's scroll-edge effect to keep its title legible. iOS 18 and
 * older have none, so rows would slide under the title and the plus: there the bar takes the
 * standard bar material.
 */
const PRE_GLASS_BAR: NativeStackNavigationOptions = IOS_PRE_GLASS ? { headerBlurEffect: 'systemChromeMaterial' } : {}

/**
 * Header options for a tab's root screen.
 *
 * iOS: the native UINavigationBar with an inline title, so the title shares one
 * row with the plus. A large title sits under that row and left an empty band at
 * the top of every tab. Transparent so iOS 26's scroll-edge effect (and Liquid
 * Glass bar buttons) render the way they do in Health. Android: a Material top
 * app bar on the dynamic surface colour.
 */
export function tabStackOptions(theme: Theme): NativeStackNavigationOptions {
  return IOS
    ? {
        headerLargeTitleEnabled: false,
        headerTransparent: true,
        headerShadowVisible: false,
        headerLargeTitleShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: theme.bg },
        ...PRE_GLASS_BAR,
      }
    : {
        headerStyle: { backgroundColor: theme.bg as string },
        headerTintColor: theme.text as string,
        headerTitleStyle: { fontSize: 22, fontWeight: '400' },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: theme.bg },
      }
}

/**
 * For a tab root with the pinned day header (Home, Food, Workouts), on top of `tabStackOptions`.
 * iOS: an opaque bar on the screen colour, so the page starts under the bar and the week strip sits
 * directly beneath the title; a transparent bar would let rows slide under both. Android's top app
 * bar is opaque already.
 */
export function dayTabRootOptions(theme: Theme): NativeStackNavigationOptions {
  return IOS ? { headerTransparent: false, headerStyle: { backgroundColor: theme.bg as string } } : {}
}

/**
 * For sheets and pushed screens whose content is a SwiftUI Form (Host) under an inline title.
 * react-native-screens never finds SwiftUI's own scroll view, so a transparent bar would let rows
 * slide under the title. An opaque bar on the grouped page colour, as the day tabs use: a blur
 * material here also showed at rest, a grey band over the top of the page.
 */
export function formHeaderOptions(theme: Theme): NativeStackNavigationOptions {
  return dayTabRootOptions(theme)
}

/** A page sheet with its own navigation bar (Cancel / title / Done). */
export function modalScreenOptions(theme: Theme): NativeStackNavigationOptions {
  return {
    presentation: 'modal',
    headerShown: true,
    headerShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: theme.bg },
    ...(IOS
      ? { headerTransparent: true, ...PRE_GLASS_BAR }
      : {
          headerStyle: { backgroundColor: theme.bg as string },
          headerTintColor: theme.text as string,
          headerTitleStyle: { fontSize: 22, fontWeight: '400' },
        }),
  }
}

/**
 * The React Navigation theme. Without it the native header draws its title in
 * the LIGHT theme's text colour even in dark mode. iOS keeps React Navigation's
 * own light/dark values (system blue, near-label text); Android takes the
 * Material You palette.
 */
export function navigationTheme(theme: Theme): typeof DefaultTheme {
  const base = theme.isDark ? DarkTheme : DefaultTheme
  if (IOS) return base
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: String(theme.tint),
      background: String(theme.bg),
      card: String(theme.bg),
      text: String(theme.text),
      border: String(theme.border),
    },
  }
}

/**
 * A form sheet that rests at a medium detent with the grabber showing; drag up
 * for full height. On Android this is a full-screen modal with a top app bar.
 */
export function sheetScreenOptions(theme: Theme): NativeStackNavigationOptions {
  return {
    // Android: react-native-screens draws no header on a formSheet, which left
    // these screens with no title and no confirm action, so they are modals there.
    presentation: IOS ? 'formSheet' : 'modal',
    sheetAllowedDetents: [0.55, 1.0],
    sheetGrabberVisible: true,
    headerShown: true,
    headerShadowVisible: false,
    contentStyle: { backgroundColor: theme.bg },
    ...(IOS
      ? { headerTransparent: true, ...PRE_GLASS_BAR }
      : {
          headerStyle: { backgroundColor: theme.bg as string },
          headerTintColor: theme.text as string,
        }),
  }
}
