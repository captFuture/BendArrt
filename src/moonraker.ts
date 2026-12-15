/** Connection to the BendArr through Moonraker, the same interface Mainsail uses. */

export interface MachineStatus {
  /** Klipper runs and nothing is being drawn, so a drawing could start now */
  idle: boolean
  text: string
}

export class MachineError extends Error {}

/** "192.168.1.5", "bendarr.local" or a pasted Mainsail address to the address of Moonraker */
export function moonrakerUrl(address: string): string {
  const text = address.trim().replace(/\/+$/, '')
  if (!text) throw new MachineError('Bitte die Adresse des BendArr eintragen.')
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`)
  } catch {
    throw new MachineError(`„${text}“ ist keine gültige Adresse.`)
  }
  const hasPort = /:\d+$/.test(text.replace(/^https?:\/\//i, '').split('/')[0])
  if (!hasPort && url.protocol === 'http:') url.port = '7125'
  return url.origin
}

/** Name for a file on the machine: no folders, always ending in .gcode */
export function machineFileName(name: string): string {
  const base = name.trim().replace(/\.gcode$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '')
  return `${base || 'zeichnung'}.gcode`
}

async function request(url: string, init?: RequestInit, timeout = 5000): Promise<any> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch {
    throw new MachineError('Der BendArr antwortet nicht. Ist er eingeschaltet und stimmt die Adresse?')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) throw new MachineError('Moonraker verlangt eine Anmeldung. Dieses Gerät fehlt dort unter trusted_clients.')
    if (response.status === 403) throw new MachineError('Moonraker lehnt die Datei ab. Wird sie gerade gezeichnet? Dann bitte einen anderen Namen nehmen.')
    if (response.status === 413) throw new MachineError('Die Datei ist zu groß für den Server.')
    throw new MachineError(`Der BendArr meldet einen Fehler: ${body?.error?.message ?? response.status}`)
  }
  if (body === null) throw new MachineError('Unter dieser Adresse läuft kein Moonraker.')
  return body.result ?? body
}

/** True if this page comes from the machine itself, where nginx passes /server on to Moonraker */
export async function servedByMachine(): Promise<boolean> {
  try {
    const info = await request('/server/info', undefined, 2000)
    return 'klippy_state' in info
  } catch {
    return false
  }
}

export async function machineStatus(base: string): Promise<MachineStatus> {
  const info = await request(`${base}/server/info`)
  if (info.klippy_state !== 'ready') {
    return { idle: false, text: 'Klipper ist nicht bereit. Bitte in Mainsail nachsehen.' }
  }
  const { status } = await request(`${base}/printer/objects/query?print_stats=state,filename&virtual_sdcard=progress`)
  const { state, filename } = status.print_stats
  if (state !== 'printing' && state !== 'paused') return { idle: true, text: 'Verbunden, bereit zum Zeichnen.' }
  const percent = Math.round(status.virtual_sdcard.progress * 100)
  return {
    idle: false,
    text: `${state === 'paused' ? 'Pausiert bei' : 'Zeichnet gerade'} „${filename}“ (${percent} %).`,
  }
}

export async function fileExists(base: string, name: string): Promise<boolean> {
  const files: { path: string }[] = await request(`${base}/server/files/list?root=gcodes`)
  return files.some((file) => file.path === name)
}

/** Uploads the file; with `draw` the machine starts right away. Returns whether it started. */
export async function upload(base: string, name: string, gcode: string, draw: boolean): Promise<boolean> {
  const form = new FormData()
  form.append('root', 'gcodes')
  form.append('print', String(draw))
  form.append('file', new Blob([gcode], { type: 'text/plain' }), name)
  // Large files over a slow WiFi, plus the time Moonraker needs to look through the file
  const result = await request(`${base}/server/files/upload`, { method: 'POST', body: form }, 300_000)
  return result.print_started === true
}
