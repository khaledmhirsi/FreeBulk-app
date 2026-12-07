import { describe, expect, it, vi } from 'vitest'

const log: string[] = []

// Android cancels a render whose context the JS side has let go of (seen on a phone as
// MEAL-PHOTO-READ: "DeferredCoroutine was cancelled"), so the context must be held until the save is done.
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      resize: () => undefined,
      release: () => log.push('context released'),
      renderAsync: async () => ({
        release: () => log.push('image released'),
        saveAsync: async () => {
          await Promise.resolve()
          log.push('saved')
          return { base64: 'abc', uri: 'file:///cache/ImageManipulator/x.jpg' }
        },
      }),
    }),
  },
}))
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    delete() {
      log.push(`deleted ${this.uri}`)
    }
  },
}))
vi.mock('../db/expo-adapter', () => ({}))
vi.mock('../db/portions', () => ({}))
vi.mock('../data/repo', () => ({}))
vi.mock('../inference/credentials', () => ({}))
vi.mock('../inference/pathA/client', () => ({}))
vi.mock('./capture', () => ({}))

const { preprocess } = await import('./orchestrator')

describe('preprocess', () => {
  it('deletes the resized temp file once its base64 is read, and holds the manipulator context until the photo is saved, then releases it', async () => {
    expect(await preprocess('file:///photo.jpg')).toBe('abc')
    expect(log).toEqual(['saved', 'deleted file:///cache/ImageManipulator/x.jpg', 'image released', 'context released'])
  })
})
