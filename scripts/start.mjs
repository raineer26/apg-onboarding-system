// Runs both installed apps (after "npm run build"): APG Onboard on port 4310 and APG Certify on port 4320.
import { spawn } from 'node:child_process';

// Fixed command strings (no user input), run through the shell so npm resolves on Windows too.
const PARTS = [
  { label: 'onboard', command: 'npm run start -w server' },
  { label: 'certify', command: 'npm run start -w certify' },
];

const children = PARTS.map(({ label, command }) => {
  const child = spawn(command, { stdio: ['ignore', 'pipe', 'pipe'], shell: true });
  const prefix = `[${label}] `;
  const forward = (stream, target) =>
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) target.write(`${prefix}${line}\n`);
    });
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(`${prefix}stopped (${code ?? 'signal'})`);
    shutdown(code ?? 0);
  });
  return child;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
