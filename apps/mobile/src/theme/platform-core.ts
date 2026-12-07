/** The smallest tap target each platform asks for: 48 dp in Material, 44 pt in the iOS guidelines. */
export const minTapTarget = (os: string): number => (os === 'android' ? 48 : 44)

/** iOS before 26 has no Liquid Glass: no glass button styles, and no scroll-edge effect under a transparent bar. */
export function iosBeforeGlass(os: string, version: number | string | undefined): boolean {
  return os === 'ios' && Number.parseInt(String(version), 10) < 26
}
