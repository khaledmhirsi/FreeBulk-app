import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The device half of the stored-photo shrink, with the file system and the image module replaced by stand-ins. */

const MEALS = 'file:///docs/meals/'
/** uri -> what is in the file */
const files = new Map<string, string>()
const sizes = new Map<string, { width: number; height: number }>()
const log: string[] = []
let saveFails = false

vi.mock('expo-file-system', () => {
  class File {
    uri: string
    constructor(a: string | { uri: string }, name?: string) {
      this.uri = typeof a === 'string' ? a : `${a.uri}${name}`
    }
    get exists() {
      return files.has(this.uri)
    }
    delete() {
      files.delete(this.uri)
    }
    moveSync(dest: File, options?: { overwrite?: boolean }) {
      if (files.has(dest.uri) && !options?.overwrite) throw new Error('destination exists')
      files.set(dest.uri, files.get(this.uri)!)
      files.delete(this.uri)
    }
  }
  class Directory {
    uri = MEALS
    create() {}
  }
  return { File, Directory, Paths: { document: 'file:///docs/' } }
})
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => {
      let size = sizes.get(uri)!
      return {
        resize: (to: { width?: number; height?: number }) => {
          const k = to.width != null ? to.width / size.width : to.height! / size.height
          size = { width: Math.round(size.width * k), height: Math.round(size.height * k) }
        },
        release: () => log.push('context released'),
        renderAsync: async () => {
          if (!files.has(uri)) throw new Error('cannot decode')
          const { width, height } = size
          return {
            width,
            height,
            release: () => undefined,
            saveAsync: async (o: { compress: number; format: string }) => {
              if (saveFails) throw new Error('disk full')
              const out = `file:///cache/ImageManipulator/${log.length}.jpg`
              files.set(out, `${width}x${height} ${o.format} q${o.compress}`)
              log.push(`saved ${width}x${height}`)
              return { uri: out }
            },
          }
        },
      }
    },
  },
}))
vi.mock('../data/repo', () => ({}))
vi.mock('../data/log-day', () => ({}))

const { shrinkStored, storedPhotosSettled } = await import('./capture')

const photo = (name: string, width: number, height: number, dir = MEALS) => {
  files.set(`${dir}${name}`, 'camera original')
  sizes.set(`${dir}${name}`, { width, height })
  return `${dir}${name}`
}

beforeEach(() => {
  files.clear()
  sizes.clear()
  log.length = 0
  saveFails = false
})

describe('shrinkStored', () => {
  it('replaces a full-size stored photo, under the same name, with a 1600 px JPEG at quality 0.8', async () => {
    const landscape = photo('1-a.jpg', 4032, 3024)
    const portrait = photo('2-b.jpg', 3024, 4032)
    await shrinkStored([landscape, portrait])
    expect(files.get(landscape)).toBe('1600x1200 jpeg q0.8')
    expect(files.get(portrait)).toBe('1200x1600 jpeg q0.8')
    // Nothing is left behind in the cache.
    expect([...files.keys()].sort()).toEqual([landscape, portrait])
  })

  it('is made once: a photo already small is not encoded again', async () => {
    const small = photo('3-c.jpg', 1600, 1200)
    await shrinkStored([small])
    expect(files.get(small)).toBe('camera original')
    expect(log).toEqual(['context released'])
  })

  it('touches only photos in meals/, and a failure keeps the full-size photo', async () => {
    const elsewhere = photo('shot.jpg', 4032, 3024, 'file:///cache/Camera/')
    const kept = photo('4-d.jpg', 4032, 3024)
    saveFails = true
    await shrinkStored([elsewhere, kept])
    expect(files.get(elsewhere)).toBe('camera original')
    expect(files.get(kept)).toBe('camera original')
  })

  it('a photo discarded while it was being shrunk is not put back', async () => {
    const gone = photo('5-e.jpg', 4032, 3024)
    const done = shrinkStored([gone])
    await Promise.resolve()
    await Promise.resolve()
    files.delete(gone)
    await done
    await storedPhotosSettled()
    expect([...files.keys()]).toEqual([])
  })
})
