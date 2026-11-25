// Starts both apps for development:
//   APG Onboard: API on 4310, screens on http://localhost:5180
//   APG Certify: API on 4320, screens on http://localhost:5181
import { spawn } from 'node:child_process';

// Fixed command strings (no user input), run through the shell so npm resolves on Windows too.
const PARTS = [
  { label: 'onboard', command: 'npm run dev -w server' },
  { label: 'certify', command: 'npm run dev -w certify' },
  { label: 'onboard-ui', command: 'npm run dev -w client' },
  { label: 'certify-ui', command: 'npm run dev:certify -w client' },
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

console.log('APG Onboard: http://localhost:5180   APG Certify: http://localhost:5181');

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
