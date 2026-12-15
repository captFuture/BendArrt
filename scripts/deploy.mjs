// Copies the app to the Pi and installs it: npm run deploy -- user@host
import { spawnSync } from 'node:child_process'

const target = process.argv[2]
if (!/^[\w.-]+@[\w.-]+$/.test(target ?? '')) {
  console.error('Usage: npm run deploy -- user@address')
  process.exit(1)
}

function run(command, ...args) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' })
  if (error) console.error(`Cannot start ${command}: ${error.message}`)
  if (status !== 0) process.exit(status ?? 1)
}

run('ssh', target, 'rm -rf bendarrt-upload && mkdir bendarrt-upload')
run('scp', '-r', 'dist', 'pi', `${target}:bendarrt-upload/`)
// sudo can ask for a password, thus ssh needs a terminal (-t).
run('ssh', '-t', target, "sed -i 's/\\r$//' bendarrt-upload/pi/install.sh && bash bendarrt-upload/pi/install.sh")
