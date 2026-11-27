import { spawn } from 'node:child_process';
import { createServer as createSocket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServer, preview } from 'vite';

// Fail on occupied ports rather than connect to another application's worker.
async function checkPort(port) {
  await new Promise((resolve, reject) => {
    const server = createSocket();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

let worker, web, stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await web?.close?.();
  if (web?.httpServer) await new Promise(resolve => web.httpServer.close(resolve));
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    await new Promise(resolve => {
      const timeout = setTimeout(() => { worker.kill('SIGKILL'); }, 5000);
      worker.once('exit', () => { clearTimeout(timeout); resolve(); });
      worker.kill('SIGTERM');
    });
  }
  process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void stop());

try {
  await checkPort(5173);
  await checkPort(8787);
  worker = spawn(process.execPath, [
    fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url)),
    'dev', '--local', '--ip', '127.0.0.1', '--port', '8787', '--inspector-port', '0',
  ], { stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', BROWSER: 'none' } });
  worker.once('error', error => { console.error(error.message); void stop(1); });
  worker.once('exit', code => { if (!stopping) void stop(code || 1); });
  let ready = false;
  for (let attempt = 0; attempt < 120 && !stopping; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:8787/health', { signal: AbortSignal.timeout(500) });
      const health = await response.json();
      if (response.ok && health.service === 'signaling-and-chat') { ready = true; break; }
    } catch { /* Wait for the local runtime to start. */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (stopping) { /* Startup was stopped. */ }
  else if (!ready) throw new Error('Local signaling did not start within 30 seconds.');
  else {
    web = process.argv.includes('--preview') ? await preview() : await createServer();
    if ('listen' in web) await web.listen();
    web.printUrls();
  }
} catch (error) {
  console.error(error.message);
  await stop(1);
}
