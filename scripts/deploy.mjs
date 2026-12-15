// npm run deploy -- user@host: copies the built app to the Pi and installs it there.
// Uses the ssh and scp that come with Windows, macOS and Linux.
import { spawnSync } from 'node:child_process'

const target = process.argv[2]
if (!/^[\w.-]+@[\w.-]+$/.test(target ?? '')) {
  console.error('Aufruf: npm run deploy -- benutzer@adresse')
  process.exit(1)
}

function run(command, ...args) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' })
  if (error) console.error(`${command} lässt sich nicht starten: ${error.message}`)
  if (status !== 0) process.exit(status ?? 1)
}

run('ssh', target, 'rm -rf bendarrt-upload && mkdir bendarrt-upload')
run('scp', '-r', 'dist', 'pi', `${target}:bendarrt-upload/`)
// -t: sudo may ask for the password
run('ssh', '-t', target, "sed -i 's/\\r$//' bendarrt-upload/pi/install.sh && bash bendarrt-upload/pi/install.sh")
