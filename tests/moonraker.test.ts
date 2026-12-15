import { describe, expect, it } from 'vitest'
import { machineFileName, moonrakerUrl } from '../src/moonraker'

describe('moonraker', () => {
  it('finds the address of Moonraker', () => {
    expect(moonrakerUrl('192.168.1.5')).toBe('http://192.168.1.5:7125')
    expect(moonrakerUrl(' http://bendarr.local/ ')).toBe('http://bendarr.local:7125')
    expect(moonrakerUrl('http://bendarr.local/#/files')).toBe('http://bendarr.local:7125')
    expect(moonrakerUrl('localhost:7126')).toBe('http://localhost:7126')
    expect(moonrakerUrl('https://plotter.example')).toBe('https://plotter.example')
    expect(() => moonrakerUrl(' ')).toThrow('Adresse')
    expect(() => moonrakerUrl('a b')).toThrow()
  })
  it('makes safe file names', () => {
    expect(machineFileName('löwe')).toBe('löwe.gcode')
    expect(machineFileName('a/../b.GCODE')).toBe('a_.._b.gcode')
    expect(machineFileName('..')).toBe('zeichnung.gcode')
  })
})
