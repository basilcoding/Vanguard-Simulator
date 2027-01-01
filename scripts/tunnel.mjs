import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), '..');
const args = process.argv.slice(2);
const devMode = args.includes('--dev');
const portArgIdx = args.indexOf('--port');
const targetPort = portArgIdx >= 0 && args[portArgIdx + 1] ? Number(args[portArgIdx + 1]) : devMode ? 5173 : 4000;

function checkHttp(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function hasNgrok() {
  const res = spawnSync('ngrok', ['version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  return res.status === 0;
}

const children = [];
let shuttingDown = false;
function cleanup() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      if (!child.killed) child.kill('SIGINT');
    } catch {
      // ignore
    }
  }
}
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

async function main() {
  if (!hasNgrok()) {
    console.error('[tunnel] ngrok CLI not found on PATH.');
    console.error('Install ngrok from https://ngrok.com/download and authenticate with: ngrok config add-authtoken <TOKEN>');
    process.exit(1);
  }

  if (!devMode) {
    const clientIndex = path.join(repoRoot, 'apps', 'client', 'dist', 'index.html');
    const serverEntry = path.join(repoRoot, 'apps', 'server', 'dist', 'index.js');
    if (!fs.existsSync(clientIndex) || !fs.existsSync(serverEntry)) {
      console.log('[tunnel] Built client/server not found — running npm run build first...');
      const build = spawnSync('npm', ['run', 'build'], {
        cwd: repoRoot,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
      if (build.status !== 0) process.exit(build.status ?? 1);
    }

    const serverUp = await checkHttp(`http://127.0.0.1:${targetPort}/api/health`);
    if (!serverUp) {
      console.log(`[tunnel] Starting game server on http://127.0.0.1:${targetPort} (serving built client + API + WebSocket)...`);
      const srv = spawn(process.execPath, [serverEntry], {
        cwd: path.join(repoRoot, 'apps', 'server'),
        env: { ...process.env, PORT: String(targetPort) },
        stdio: 'inherit',
      });
      children.push(srv);
      srv.on('exit', (code) => {
        if (!shuttingDown) {
          console.error(`[tunnel] Server exited with code ${code}`);
          cleanup();
          process.exit(code ?? 1);
        }
      });

      let ready = false;
      for (let i = 0; i < 40; i++) {
        if (await checkHttp(`http://127.0.0.1:${targetPort}/api/health`)) {
          ready = true;
          break;
        }
        await sleep(250);
      }
      if (!ready) {
        console.error(`[tunnel] Timed out waiting for server on port ${targetPort}.`);
        cleanup();
        process.exit(1);
      }
    } else {
      console.log(`[tunnel] Using existing server already running on port ${targetPort}.`);
    }
  } else {
    const devUp = await checkHttp(`http://127.0.0.1:${targetPort}`);
    if (!devUp) {
      console.warn(`[tunnel] Warning: nothing answered on http://127.0.0.1:${targetPort} yet. Start "npm run dev" in another terminal.`);
    }
  }

  console.log(`[tunnel] Opening ngrok HTTPS/WSS tunnel to http://127.0.0.1:${targetPort}...`);
  const ngrok = spawn('ngrok', ['http', String(targetPort), '--log=stdout'], {
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32',
  });
  children.push(ngrok);

  let printedUrl = false;
  let sawScopeError = false;
  ngrok.stdout.on('data', (buf) => {
    const line = buf.toString('utf8');
    if (line.includes('ERR_NGROK_15014') && !sawScopeError) {
      sawScopeError = true;
      console.error('\n[tunnel] Your saved ngrok credential is missing the "tunnel:start" scope (ERR_NGROK_15014).');
      console.error('Fix (takes ~30 seconds):');
      console.error('  1. Open https://dashboard.ngrok.com/get-started/your-authtoken');
      console.error('     (OR if using a scoped token/PAT, ensure it includes the "tunnel:start" scope under');
      console.error('     https://dashboard.ngrok.com/tunnels/authtokens or API/IAM settings.)');
      console.error('  2. Copy your Authtoken and run:');
      console.error('       ngrok config add-authtoken <YOUR_AUTHTOKEN>');
      console.error('  3. Re-run:  npm run tunnel\n');
      return;
    }
    if (line.includes('ERR_NGROK_4018')) {
      console.error('\n[tunnel] No ngrok authtoken configured (ERR_NGROK_4018).');
      console.error('Run:  ngrok config add-authtoken <YOUR_AUTHTOKEN>\n');
      return;
    }
    if (line.includes('ERR_NGROK') || line.toLowerCase().includes('error')) {
      process.stderr.write(line);
    }
  });
  ngrok.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[tunnel] ngrok exited with code ${code}`);
      cleanup();
      process.exit(code ?? 1);
    }
  });

  for (let i = 0; i < 40; i++) {
    try {
      const info = await fetchJson('http://127.0.0.1:4040/api/tunnels');
      const pub = info?.tunnels?.find((t) => typeof t.public_url === 'string' && t.public_url.startsWith('https://'));
      if (pub) {
        console.log('\n==============================================================');
        console.log(`  Share this link with your friend:  ${pub.public_url}`);
        console.log(`  Tunneling to local port:           ${targetPort} (${devMode ? 'Vite dev server' : 'Built client + API + WS'})`);
        console.log('  Note: Admin console (:5174) stays strictly local.');
        console.log('  Note: First load on ngrok shows "Visit Site" — click once.');
        console.log('  Press Ctrl+C to stop the tunnel.');
        console.log('==============================================================\n');
        printedUrl = true;
        break;
      }
    } catch {
      // ngrok inspector API not up yet
    }
    await sleep(300);
  }

  if (!printedUrl) {
    console.log('[tunnel] ngrok is running — check http://127.0.0.1:4040 for the public URL.');
  }
}

main().catch((err) => {
  console.error('[tunnel] Fatal error:', err);
  cleanup();
  process.exit(1);
});
