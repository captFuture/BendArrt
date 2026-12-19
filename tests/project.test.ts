import { describe, expect, it } from 'vitest'
import { readProject, writeProject, type Project } from '../src/core/project'

const project: Project = {
  settings: { paperWidth: 420, style: 'squares', slots: [{ pen: { id: '68-46' }, weight: 100, hidden: false }] },
  rotation: 3,
  texts: [{ text: 'Alles Gute,\nMax!', font: 'script', size: 25, align: 'center', lineSpacing: 1.8, x: 0, y: 300, pen: 0, keepFree: true, space: 4 }],
  source: { name: 'cat.jpg', type: 'image/jpeg', data: Uint8Array.from({ length: 100_000 }, (_, i) => (i * 7) & 255) },
}

describe('project files', () => {
  it('saves and opens all parts', () => {
    const text = writeProject(project, new Date('2026-12-18T10:00:00Z'))
    expect(JSON.parse(text)).toMatchObject({ format: 'bendarr-project', version: 1, saved: '2026-12-18T10:00:00.000Z' })
    expect(readProject(text)).toEqual(project)
  })

  it('keeps a project without a picture', () => {
    expect(readProject(writeProject({ ...project, source: null })).source).toBeNull()
  })

  it('refuses other files and newer versions', () => {
    expect(() => readProject('hello')).toThrow()
    expect(() => readProject('{"format":"other"}')).toThrow()
    expect(() => readProject('{"format":"bendarr-project","version":2}')).toThrow()
  })
})
