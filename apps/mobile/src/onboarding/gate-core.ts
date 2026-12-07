/**
 * Where the root gate sends someone, or null to leave them where they are.
 *
 * A finished user never sees onboarding. An unfinished one may enter only at the
 * welcome screen, Restore from a Backup (a new phone's way in) or Privacy; a link
 * to any other step would skip the questions and save a default profile.
 */
export function gateTarget(done: boolean, segments: readonly string[]): string | null {
  const [root, step] = segments
  if (done) return root === 'onboarding' ? '/' : null
  if (root === 'privacy') return null
  if (root === 'onboarding' && (step === undefined || step === 'index' || step === 'restore')) return null
  return '/onboarding'
}
