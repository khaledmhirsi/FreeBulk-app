import { router } from 'expo-router'
import { useMemo } from 'react'
import { usePreferences } from '../hooks/usePreferences'
import { resolvePhoto } from '../scan/capture'
import { ListRow, ListSection } from '../ui/List'
import { CAN_SAVE, savePhoto } from './gallery'
import { photoActions } from './photo-rules'
import { shareMealParams } from './share-card-core'

/**
 * Share and Save to Photos for a meal photo scan. `photoUri` is the stored value: it is resolved
 * here, because the stored absolute URI can go stale. `totals` are the numbers the screen shows.
 * `beforeShare` runs before the card opens; it resolves false to keep the user where they are.
 */
export function PhotoActions({
  photoUri,
  isMealPhoto,
  totals,
  beforeShare,
}: {
  photoUri: string | null
  isMealPhoto: boolean
  totals: { kcal: number; protein_g: number; carbs_g: number; fat_g: number }
  beforeShare?: () => Promise<boolean>
}) {
  const { prefs } = usePreferences()
  const file = useMemo(() => resolvePhoto(photoUri), [photoUri])
  // Loading preferences: show nothing yet, so Save to Photos does not flash in and out.
  if (!prefs || !file) return null
  const { share, save } = photoActions({ photoUri, fileExists: true, isMealPhoto, autoSave: prefs.autoSavePhotos, canSave: CAN_SAVE })
  if (!share && !save) return null
  return (
    <ListSection inset={false}>
      {share ? (
        <ListRow
          title="Share"
          subtitle="Makes a picture of this meal with its macros"
          icon="export"
          action
          onPress={() =>
            void (async () => {
              if (beforeShare && !(await beforeShare())) return
              router.push({ pathname: '/share-meal', params: shareMealParams({ photoUri: file, ...totals }) })
            })()
          }
        />
      ) : null}
      {save ? <ListRow title="Save to Photos" subtitle="Adds the photo to your photo library" icon="photo" action onPress={() => void savePhoto(file)} /> : null}
    </ListSection>
  )
}
