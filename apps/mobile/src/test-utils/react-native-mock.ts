export const Platform = {
  OS: 'ios' as 'ios' | 'android' | 'windows' | 'macos' | 'web',
  select: <T>(specifics: { [platform: string]: T | undefined }): T | undefined =>
    specifics[Platform.OS] ?? specifics.default,
}
