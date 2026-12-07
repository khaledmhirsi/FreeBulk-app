import { router, useNavigation } from 'expo-router'
import { useCallback } from 'react'

/**
 * Close a modal that contains its own stack, from any depth.
 *
 * Inside a nested stack `router.back()` only pops one step; the parent
 * navigator owns the modal itself, so dismissing goes through it.
 */
export function useCloseModal(): () => void {
  const navigation = useNavigation()
  return useCallback(() => {
    const parent = navigation.getParent()
    if (parent?.canGoBack()) parent.goBack()
    else closeModal()
  }, [navigation])
}

/** Close a one-screen modal. Home when it is the root: a restored route has nothing to go back to. */
export function closeModal(): void {
  if (router.canGoBack()) router.back()
  else router.replace('/')
}
