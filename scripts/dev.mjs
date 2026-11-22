// Starts the API server (port 4310) and the Vite dev client (port 5180) together. Open http://localhost:5180
import { spawn } from 'node:child_process';

const children = ['server', 'client'].map((name) => {
  // One fixed command string (no user input), run through the shell so npm resolves on Windows too.
  const child = spawn(`npm run dev -w ${name}`, { stdio: ['ignore', 'pipe', 'pipe'], shell: true });
  const prefix = `[${name}] `;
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
