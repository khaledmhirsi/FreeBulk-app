const { withDangerousMod, withXcodeProject } = require('@expo/config-plugins')
const fs = require('fs')
const path = require('path')

/**
 * Gives the widget extension its own privacy manifest.
 *
 * expo-widgets 57 writes none, and App Store Connect checks each bundle on its
 * own: the app's manifest does not cover `PlugIns/ExpoWidgetsTarget.appex`.
 * The reasons are the ones the code linked into the extension needs, copied
 * from the manifests those pods ship (see Pods-ExpoWidgetsTarget-resources.sh):
 * React-Core (C617.1, CA92.1), React-cxxreact (C617.1), React-timing (35F9.1),
 * plus 1C8F.1 for the App Group defaults expo-widgets reads (WidgetsStorage.swift).
 *
 * Must be listed BEFORE 'expo-widgets' in app.config.ts: Xcode-project mods run
 * last-registered first, and this one needs the target expo-widgets creates.
 */
const TARGET = 'ExpoWidgetsTarget'
const FILE = 'PrivacyInfo.xcprivacy'

const api = (type, reasons) => `		<dict>
			<key>NSPrivacyAccessedAPIType</key>
			<string>${type}</string>
			<key>NSPrivacyAccessedAPITypeReasons</key>
			<array>
${reasons.map((r) => `				<string>${r}</string>`).join('\n')}
			</array>
		</dict>`

const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSPrivacyTracking</key>
	<false/>
	<key>NSPrivacyTrackingDomains</key>
	<array/>
	<key>NSPrivacyCollectedDataTypes</key>
	<array/>
	<key>NSPrivacyAccessedAPITypes</key>
	<array>
${api('NSPrivacyAccessedAPICategoryFileTimestamp', ['C617.1'])}
${api('NSPrivacyAccessedAPICategoryUserDefaults', ['CA92.1', '1C8F.1'])}
${api('NSPrivacyAccessedAPICategorySystemBootTime', ['35F9.1'])}
	</array>
</dict>
</plist>
`

const unquote = (s) => String(s ?? '').replace(/^"|"$/g, '')

/** Adds the manifest to the widget target's resources. Safe to run twice. */
function addToProject(project) {
  const targets = project.pbxNativeTargetSection()
  const targetUuid = Object.keys(targets).find((k) => !k.endsWith('_comment') && unquote(targets[k].name) === TARGET)
  const group = project.pbxGroupByName(TARGET)
  if (!targetUuid || !group) {
    throw new Error(`withWidgetPrivacyManifest: no ${TARGET} in the Xcode project. List this plugin before 'expo-widgets' in app.config.ts.`)
  }
  if (group.children.some((c) => c.comment === FILE)) return

  const { buildPhase } = project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid)
  // By hand, not through addBuildPhase's file list: that looks files up by path, and the
  // app target already has a file with this name.
  const fileRef = project.generateUuid()
  const buildFile = project.generateUuid()
  const refs = project.pbxFileReferenceSection()
  refs[fileRef] = { isa: 'PBXFileReference', lastKnownFileType: 'text.xml', path: FILE, sourceTree: '"<group>"' }
  refs[`${fileRef}_comment`] = FILE
  const builds = project.pbxBuildFileSection()
  builds[buildFile] = { isa: 'PBXBuildFile', fileRef, fileRef_comment: FILE }
  builds[`${buildFile}_comment`] = `${FILE} in Resources`
  buildPhase.files.push({ value: buildFile, comment: `${FILE} in Resources` })
  group.children.push({ value: fileRef, comment: FILE })
}

module.exports = function withWidgetPrivacyManifest(config) {
  config = withDangerousMod(config, [
    'ios',
    (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, TARGET)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, FILE), MANIFEST)
      return cfg
    },
  ])
  return withXcodeProject(config, (cfg) => {
    addToProject(cfg.modResults)
    return cfg
  })
}
module.exports.addToProject = addToProject
module.exports.MANIFEST = MANIFEST
