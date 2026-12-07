import { launchImageLibraryAsync } from 'expo-image-picker'

/** Opens the system photo picker for up to `limit` photos. Their uris in order, [] when cancelled; throws when the picker fails (the caller shows it). */
export async function pickPhotos(limit: number): Promise<string[]> {
  // selectionLimit 0 means "no limit" to the picker, so never ask for none.
  if (limit < 1) return []
  const r = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: limit > 1, selectionLimit: limit })
  return r.canceled ? [] : r.assets.slice(0, limit).map((a) => a.uri)
}
