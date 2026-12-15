/** Connection to the BendArr through Moonraker */

import { formatPercent, t } from './core/i18n'

export interface MachineStatus {
  /** The machine is ready to start a drawing. */
  idle: boolean
  text: string
}

export class MachineError extends Error {}

/** Makes the Moonraker address from an IP address, a host name or a Mainsail address. */
export function moonrakerUrl(address: string): string {
  const text = address.trim().replace(/\/+$/, '')
  if (!text) throw new MachineError(t('Enter the address of the BendArr.'))
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`)
  } catch {
    throw new MachineError(t('“{0}” is not a valid address.', text))
  }
  const hasPort = /:\d+$/.test(text.replace(/^https?:\/\//i, '').split('/')[0])
  if (!hasPort && url.protocol === 'http:') url.port = '7125'
  return url.origin
}

/** Makes a file name without folders that ends with .gcode. */
export function machineFileName(name: string): string {
  const base = name.trim().replace(/\.gcode$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '')
  return `${base || 'drawing'}.gcode`
}

async function request(url: string, init?: RequestInit, timeout = 5000): Promise<any> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch {
    throw new MachineError(t('The BendArr does not answer. Is it on, and is the address correct?'))
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) throw new MachineError(t('Moonraker asks for a login. Add this device to trusted_clients.'))
    if (response.status === 403) throw new MachineError(t('Moonraker rejects the file. If the machine draws this file now, use a different name.'))
    if (response.status === 413) throw new MachineError(t('The file is too large for the server.'))
    throw new MachineError(t('The BendArr reports an error: {0}', body?.error?.message ?? response.status))
  }
  if (body === null) throw new MachineError(t('There is no Moonraker at this address.'))
  return body.result ?? body
}

/** Does this page come from the machine? Then nginx sends /server to Moonraker. */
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
    return { idle: false, text: t('Klipper is not ready. Check Mainsail.') }
  }
  const { status } = await request(`${base}/printer/objects/query?print_stats=state,filename&virtual_sdcard=progress`)
  const { state, filename } = status.print_stats
  if (state !== 'printing' && state !== 'paused') return { idle: true, text: t('Connected and ready to draw.') }
  const percent = formatPercent(status.virtual_sdcard.progress * 100)
  const text = state === 'paused' ? 'Paused at “{0}” ({1}).' : 'Drawing “{0}” now ({1}).'
  return { idle: false, text: t(text, filename, percent) }
}

export async function fileExists(base: string, name: string): Promise<boolean> {
  const files: { path: string }[] = await request(`${base}/server/files/list?root=gcodes`)
  return files.some((file) => file.path === name)
}

/** Uploads the file. With `draw`, the machine starts. Returns true if it started. */
export async function upload(base: string, name: string, gcode: string, draw: boolean): Promise<boolean> {
  const form = new FormData()
  form.append('root', 'gcodes')
  form.append('print', String(draw))
  form.append('file', new Blob([gcode], { type: 'text/plain' }), name)
  // Allow time for slow WiFi and for the file scan of Moonraker.
  const result = await request(`${base}/server/files/upload`, { method: 'POST', body: form }, 300_000)
  return result.print_started === true
}
