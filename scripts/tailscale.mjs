import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(__filename), '..');
const args = process.argv.slice(2);
const devMode = args.includes('--dev');
const useHttps = args.includes('--https');
const checkOnly = args.includes('--check');
const portArgIdx = args.indexOf('--port');
const targetPort =
  portArgIdx >= 0 && args[portArgIdx + 1]
    ? Number(args[portArgIdx + 1])
    : devMode
      ? 5173
      : 4000;

function findTailscaleExe() {
  const pathCheck = spawnSync(
    process.platform === 'win32' ? 'where.exe' : 'which',
    ['tailscale'],
    { encoding: 'utf8' },
  );
  if (pathCheck.status === 0 && pathCheck.stdout.trim()) {
    const first = pathCheck.stdout.trim().split(/\r?\n/)[0];
    if (first && fs.existsSync(first)) return first;
  }
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Tailscale\\tailscale.exe',
          'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
        ]
      : [
          '/usr/bin/tailscale',
          '/usr/local/bin/tailscale',
          '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
        ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getTailscaleStatus(exe) {
  const res = spawnSync(exe, ['status', '--json'], { encoding: 'utf8' });
  if (res.status !== 0 && !res.stdout.trim()) {
    return { ok: false, error: (res.stderr || res.stdout || 'tailscale status failed').trim() };
  }
  try {
    const data = JSON.parse(res.stdout);
    const backendState = String(data?.BackendState ?? 'Unknown');
    const ips = Array.isArray(data?.TailscaleIPs) ? data.TailscaleIPs : [];
    const ipv4 = ips.find((ip) => typeof ip === 'string' && ip.includes('.')) ?? null;
    const rawDns = typeof data?.Self?.DNSName === 'string' ? data.Self.DNSName : '';
    const dnsName = rawDns.replace(/\.$/, '') || null;
    return {
      ok: backendState === 'Running' && Boolean(ipv4),
      backendState,
      ipv4,
      dnsName,
      authUrl: typeof data?.AuthURL === 'string' && data.AuthURL ? data.AuthURL : null,
    };
  } catch (err) {
    return { ok: false, error: `Could not parse tailscale status JSON: ${String(err)}` };
  }
}

function checkHttp(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(Boolean(res.statusCode && res.statusCode < 500));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
  console.error(`[tailscale] Invalid port: ${String(targetPort)}`);
  process.exit(1);
}

const children = [];
let serveEnabledByScript = false;
let tailscaleExe = null;
let shuttingDown = false;

function cleanup() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (serveEnabledByScript && tailscaleExe) {
    console.log('[tailscale] Turning off tailscale serve --https=443...');
    spawnSync(tailscaleExe, ['serve', '--https=443', 'off'], { stdio: 'inherit' });
  }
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
  tailscaleExe = findTailscaleExe();
  if (!tailscaleExe) {
    console.error('\n[tailscale] Tailscale is not installed on this PC yet.');
    console.error('Install it once (admin prompt required):');
    if (process.platform === 'win32') {
      console.error('  winget install --id Tailscale.Tailscale -e --accept-package-agreements --accept-source-agreements');
    }
    console.error('  Or download from: https://tailscale.com/download');
    console.error('\nThen sign in, open a new terminal, and run:  npm run tailscale\n');
    process.exit(1);
  }

  const status = getTailscaleStatus(tailscaleExe);
  if (!status.ok) {
    console.error('\n[tailscale] Tailscale is installed, but not connected yet.');
    if (status.backendState) console.error(`  Current state: ${status.backendState}`);
    if (status.error) console.error(`  Detail: ${status.error}`);
    console.error('\nConnect and sign in:');
    console.error(`  "${tailscaleExe}" up`);
    if (status.authUrl) console.error(`  Sign-in URL: ${status.authUrl}`);
    console.error('\nThen re-run:  npm run tailscale\n');
    process.exit(1);
  }

  const directUrl = `http://${status.ipv4}:${targetPort}`;
  const dnsHttpUrl = status.dnsName ? `http://${status.dnsName}:${targetPort}` : null;
  const dnsHttpsUrl = status.dnsName ? `https://${status.dnsName}` : null;

  if (checkOnly) {
    console.log('[tailscale] Connected and ready!');
    console.log(`  Tailscale IPv4: ${status.ipv4}`);
    if (status.dnsName) console.log(`  MagicDNS name:  ${status.dnsName}`);
    console.log(`  Direct URL:     ${directUrl}`);
    if (dnsHttpsUrl) console.log(`  HTTPS URL:      ${dnsHttpsUrl} (with: npm run tailscale:https)`);
    return;
  }

  if (!devMode) {
    const clientIndex = path.join(repoRoot, 'apps', 'client', 'dist', 'index.html');
    const serverEntry = path.join(repoRoot, 'apps', 'server', 'dist', 'index.js');
    if (!fs.existsSync(clientIndex) || !fs.existsSync(serverEntry)) {
      console.log('[tailscale] Built client/server not found — running npm run build first...');
      const build = spawnSync('npm', ['run', 'build'], {
        cwd: repoRoot,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
      if (build.status !== 0) process.exit(build.status ?? 1);
    }

    const serverUp = await checkHttp(`http://127.0.0.1:${targetPort}/api/health`);
    if (!serverUp) {
      console.log(
        `[tailscale] Starting game server on port ${targetPort} (serving built client + API + WebSocket)...`,
      );
      const srv = spawn(process.execPath, [serverEntry], {
        cwd: path.join(repoRoot, 'apps', 'server'),
        env: { ...process.env, HOST: '0.0.0.0', PORT: String(targetPort) },
        stdio: 'inherit',
      });
      children.push(srv);
      srv.on('exit', (code) => {
        if (!shuttingDown) {
          console.error(`[tailscale] Server exited with code ${code}`);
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
        console.error(`[tailscale] Timed out waiting for server on port ${targetPort}.`);
        cleanup();
        process.exit(1);
      }
    } else {
      console.log(`[tailscale] Using existing server already running on port ${targetPort}.`);
    }
  } else {
    const devUp = await checkHttp(`http://127.0.0.1:${targetPort}`);
    if (!devUp) {
      console.warn(
        `[tailscale] Warning: nothing answered on http://127.0.0.1:${targetPort} yet. Start "npm run dev" in another terminal.`,
      );
    }
  }

  let httpsActive = false;
  if (useHttps) {
    console.log(`[tailscale] Enabling Tailscale Serve HTTPS proxy -> http://127.0.0.1:${targetPort}...`);
    const serveRes = spawnSync(
      tailscaleExe,
      ['serve', '--bg', '--https=443', `http://127.0.0.1:${targetPort}`],
      { encoding: 'utf8' },
    );
    if (serveRes.stdout) process.stdout.write(serveRes.stdout);
    if (serveRes.stderr) process.stderr.write(serveRes.stderr);
    if (serveRes.status === 0) {
      httpsActive = true;
      serveEnabledByScript = true;
    } else {
      console.warn(
        '\n[tailscale] Could not enable Tailscale Serve HTTPS automatically (enable MagicDNS & HTTPS Certificates in https://login.tailscale.com/admin/dns if needed).',
      );
      console.warn(`[tailscale] Falling back to direct HTTP URL: ${directUrl}\n`);
    }
  }

  console.log('\n====================================================================');
  if (httpsActive && dnsHttpsUrl) {
    console.log(`  Share this HTTPS link (SW image cache ON): ${dnsHttpsUrl}`);
  }
  console.log(`  Direct P2P HTTP link:                      ${directUrl}`);
  if (dnsHttpUrl) {
    console.log(`  MagicDNS HTTP link:                        ${dnsHttpUrl}`);
  }
  console.log(`  Target service:                            port ${targetPort} (${devMode ? 'Vite dev server' : 'Built client + API + WS'})`);
  console.log('  Note: Admin console UI (:5174) stays strictly local.');
  console.log('  Friend setup: Install Tailscale, then either join the same tailnet');
  console.log('  OR have you share this PC from https://login.tailscale.com/admin/machines.');
  if (httpsActive) {
    console.log('  HTTPS mode enables wss:// and persistent Service Worker image caching.');
  } else {
    console.log('  Tip: Run "npm run tailscale:https" for HTTPS + persistent Service Worker caching.');
    console.log(`  Windows Firewall tip: if friend times out, allow TCP port ${targetPort} on Private/Tailscale.`);
  }
  console.log('  Press Ctrl+C to stop.');
  console.log('====================================================================\n');

  // Keep process alive when reusing an already-running server or HTTPS proxy.
  if (children.length === 0) {
    setInterval(() => {}, 60_000);
  }
}

main().catch((err) => {
  console.error('[tailscale] Fatal error:', err);
  cleanup();
  process.exit(1);
});
