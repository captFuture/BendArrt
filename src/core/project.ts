import type { TextLayer } from './text'

/**
 * A BendArrt project file (.bendarr) is JSON with these parts:
 * - format, version: "bendarr-project" and 1
 * - settings: paper, picture, style, pens, machine speeds
 * - rotation: quarter turns of the picture (0 to 3)
 * - texts: the text layers
 * - source: the opened file in Base64, or null for text only
 */
export const PROJECT_EXTENSION = '.bendarr'
const FORMAT = 'bendarr-project'
const VERSION = 1

export interface ProjectSource {
  name: string
  type: string
  data: Uint8Array
}

export interface Project {
  settings: Record<string, unknown>
  rotation: number
  texts: TextLayer[]
  source: ProjectSource | null
}

export function writeProject(project: Project, saved = new Date()): string {
  const { source } = project
  return JSON.stringify(
    {
      format: FORMAT,
      version: VERSION,
      app: 'BendArrt',
      saved: saved.toISOString(),
      settings: project.settings,
      rotation: project.rotation,
      texts: project.texts,
      source: source && { name: source.name, type: source.type, data: toBase64(source.data) },
    },
    null,
    1,
  )
}

export class ProjectError extends Error {}

export function readProject(text: string): Project {
  let file: Record<string, unknown>
  try {
    file = JSON.parse(text)
  } catch {
    throw new ProjectError('no JSON')
  }
  if (file?.format !== FORMAT) throw new ProjectError('not a BendArrt project')
  if (typeof file.version !== 'number' || file.version > VERSION) throw new ProjectError('newer version')
  const source = file.source as { name?: unknown; type?: unknown; data?: unknown } | null
  return {
    settings: typeof file.settings === 'object' && file.settings ? (file.settings as Record<string, unknown>) : {},
    rotation: Number.isInteger(file.rotation) ? ((file.rotation as number) % 4 + 4) % 4 : 0,
    texts: Array.isArray(file.texts) ? (file.texts as TextLayer[]) : [],
    source:
      source && typeof source.data === 'string'
        ? { name: String(source.name ?? 'picture'), type: String(source.type ?? ''), data: fromBase64(source.data) }
        : null,
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
