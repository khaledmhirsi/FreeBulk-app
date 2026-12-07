import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

/** The Kotlin edit plugins/withHealthPrivacyLink.js makes to the MainActivity that `expo prebuild` writes. */
const { addPrivacyLink } = createRequire(import.meta.url)('../../plugins/withHealthPrivacyLink.js') as {
  addPrivacyLink: (source: string, scheme: string) => string
}

// Expo SDK 57's template, shortened to what the edit touches.
const MAIN_ACTIVITY = `package com.freebulk.app

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`

describe('Health Connect privacy policy link', () => {
  const out = addPrivacyLink(MAIN_ACTIVITY, 'freebulk')

  it('turns both of Health Connect’s rationale intents into a link to the Privacy screen', () => {
    expect(out).toContain('"androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE"')
    expect(out).toContain('"android.intent.action.VIEW_PERMISSION_USAGE"')
    expect(out).toContain('android.net.Uri.parse("freebulk://privacy")')
  })

  it('rewrites the launch intent before React reads it, and an intent that arrives while the app is open', () => {
    expect(out.indexOf('openPrivacyFromHealth(intent)\n    setTheme')).toBeGreaterThan(-1)
    expect(out.indexOf('openPrivacyFromHealth(intent)')).toBeLessThan(out.indexOf('super.onCreate(null)'))
    expect(out).toMatch(/override fun onNewIntent\(intent: android\.content\.Intent\) \{\n\s+openPrivacyFromHealth\(intent\)\n\s+super\.onNewIntent\(intent\)/)
  })

  it('leaves the rest of the file alone and is applied once', () => {
    expect(out).toContain('override fun getMainComponentName(): String = "main"')
    expect(addPrivacyLink(out, 'freebulk')).toBe(out)
  })

  it('stops the prebuild when the template no longer has the lines it edits', () => {
    expect(() => addPrivacyLink('class MainActivity : ReactActivity() {}', 'freebulk')).toThrow(/MainActivity/)
    expect(() => addPrivacyLink(MAIN_ACTIVITY.replace('override fun onCreate', 'override fun onNewIntent(intent: Intent) {}\n  override fun onCreate'), 'freebulk')).toThrow(/onNewIntent/)
  })
})
