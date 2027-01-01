import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import { ClientIntentSchema, type ServerMessage } from '@vanguard/protocol';
import type { PlayerId } from '@vanguard/schema';
import { createDatabase, seedDatabase, type VanguardDb } from '@vanguard/pipeline';
import { RoomManager } from './rooms/room-manager.js';
import { registerRoutes } from './routes/api.js';

function resolveRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', '..');
}

function loadEnvIfPresent(repoRoot: string): void {
  const envPath = path.join(repoRoot, '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore malformed .env entries during startup
    }
  }
}

export interface ServerInstance {
  app: FastifyInstance;
  db: VanguardDb;
  roomManager: RoomManager;
}

export async function buildServer(opts?: {
  dbPath?: string;
  repoRoot?: string;
  reportsDir?: string;
  imagesDir?: string;
  skipEnvFile?: boolean;
}): Promise<ServerInstance> {
  const repoRoot = opts?.repoRoot ?? resolveRepoRoot();
  if (!opts?.skipEnvFile) loadEnvIfPresent(repoRoot);

  const serverDir = path.join(repoRoot, 'apps', 'server');
  const configuredDb = process.env['SQLITE_PATH'];
  const dbPath =
    opts?.dbPath ??
    (configuredDb
      ? path.isAbsolute(configuredDb)
        ? configuredDb
        : path.resolve(serverDir, configuredDb)
      : fs.existsSync(path.join(serverDir, 'data', 'vanguard.db'))
        ? path.join(serverDir, 'data', 'vanguard.db')
        : path.join(repoRoot, 'data', 'vanguard.db'));
  const imagesDir = opts?.imagesDir ?? path.join(repoRoot, 'data', 'images');
  const processedImagesDir = path.join(imagesDir, 'processed');
  const reportsDir = opts?.reportsDir ?? path.join(repoRoot, 'data', 'reports');

  const db = createDatabase(dbPath);
  seedDatabase(db);
  const roomManager = new RoomManager(db, reportsDir);

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 25 } });
  await app.register(websocket);

  registerRoutes(app, { db, roomManager, repoRoot, imagesDir, processedImagesDir });

  // Serve built client SPA from the same origin/port when available (ideal for single-tunnel ngrok play)
  const clientDistDir = path.join(repoRoot, 'apps', 'client', 'dist');
  const clientIndexHtml = path.join(clientDistDir, 'index.html');
  const staticMimeMap: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.map': 'application/json; charset=utf-8',
  };
  app.setNotFoundHandler(async (req, reply) => {
    const rawPath = (req.url.split('?')[0] ?? '/');
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      rawPath.startsWith('/api/') ||
      rawPath === '/api' ||
      rawPath === '/ws' ||
      !fs.existsSync(clientIndexHtml)
    ) {
      return reply.code(404).send({ error: 'Not Found' });
    }
    const decoded = decodeURIComponent(rawPath);
    const candidate = path.resolve(clientDistDir, `.${decoded === '/' ? '/index.html' : decoded}`);
    const isSafe = candidate === clientDistDir || candidate.startsWith(clientDistDir + path.sep);
    const targetFile =
      isSafe && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : clientIndexHtml;
    const ext = path.extname(targetFile).toLowerCase();
    const mime = staticMimeMap[ext] ?? 'application/octet-stream';
    const rel = path.relative(clientDistDir, targetFile).replace(/\\/g, '/');
    const isImmutableAsset = rel.startsWith('assets/') || rel === 'card-back.webp';
    reply.header(
      'Cache-Control',
      isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    return reply.type(mime).send(fs.readFileSync(targetFile));
  });

  app.get('/ws', { websocket: true }, (socket, req) => {
    const query = (req.query ?? {}) as { roomId?: string; playerId?: string; name?: string; token?: string };
    const roomId = query.roomId ?? '';
    const room = roomManager.rooms.get(roomId);

    // Resolve seat strictly from session token when provided so rejoin never lands on the wrong side or spectator!
    let viewer: PlayerId | 'spectator' =
      query.playerId === 'p0' || query.playerId === 'p1' ? query.playerId : 'spectator';
    if (room && query.token) {
      if (query.token === room.p0Token) viewer = 'p0';
      else if (query.token === room.p1Token) viewer = 'p1';
    } else if (room && viewer === 'spectator' && query.playerId !== 'spectator' && query.name) {
      const cleanName = query.name.trim().toLowerCase();
      if (cleanName === room.p0Name.trim().toLowerCase()) viewer = 'p0';
      else if (room.mode === 'pvp' && cleanName === room.p1Name.trim().toLowerCase()) viewer = 'p1';
    }
    const playerName = query.name ?? viewer;

    if (room) {
      // Remove any dead sockets left behind by a prior tab close / reconnect for this seat
      for (const [existingSock, meta] of room.sockets.entries()) {
        if (existingSock.readyState > 1 && meta.viewer === viewer) {
          room.sockets.delete(existingSock);
        }
      }
      room.sockets.set(socket, { viewer, name: playerName });
      const initialView = roomManager.getViewForViewer(roomId, viewer);
      if (initialView) {
        const msg: ServerMessage = { kind: 'STATE_SYNC', view: initialView };
        socket.send(JSON.stringify(msg));
      }
    }

    socket.on('message', (rawBuf: Buffer) => {
      try {
        const parsed = ClientIntentSchema.safeParse(JSON.parse(rawBuf.toString('utf8')));
        if (!parsed.success) {
          const err: ServerMessage = {
            kind: 'ERROR',
            code: 'INVALID_INTENT',
            message: parsed.error.message,
          };
          socket.send(JSON.stringify(err));
          return;
        }
        const intent = parsed.data;
        if (intent.kind === 'JOIN_ROOM') {
          const targetRoom = roomManager.rooms.get(intent.roomId);
          if (!targetRoom) {
            socket.send(JSON.stringify({ kind: 'ERROR', code: 'NO_ROOM', message: 'Room not found' }));
            return;
          }
          const assignedViewer: PlayerId | 'spectator' = intent.asSpectator
            ? 'spectator'
            : viewer;
          targetRoom.sockets.set(socket, { viewer: assignedViewer, name: intent.playerName });
          const view = roomManager.getViewForViewer(intent.roomId, assignedViewer);
          if (view) socket.send(JSON.stringify({ kind: 'STATE_SYNC', view }));
          return;
        }
        if (intent.kind === 'SUBMIT_ACTION') {
          const targetRoom = [...roomManager.rooms.values()].find(
            (r) => r.state?.matchId === intent.matchId || r.roomId === roomId,
          );
          if (!targetRoom) return;
          const res = roomManager.submitAction(targetRoom.roomId, intent.actionId, intent.action);
          if (!res.ok) {
            socket.send(
              JSON.stringify({ kind: 'ERROR', code: 'ILLEGAL_ACTION', message: res.error ?? 'Illegal action' }),
            );
            return;
          }
          socket.send(
            JSON.stringify({
              kind: 'ACTION_ACK',
              actionId: intent.actionId,
              seq: res.seq,
              duplicate: Boolean(res.duplicate),
            }),
          );
          return;
        }
        if (intent.kind === 'MANUAL_OVERRIDE') {
          const targetRoom = [...roomManager.rooms.values()].find(
            (r) => r.state?.matchId === intent.matchId || r.roomId === roomId,
          );
          if (!targetRoom) return;
          const res = roomManager.submitManualOverride(targetRoom.roomId, intent.actionId, intent.override);
          if (!res.ok) {
            socket.send(
              JSON.stringify({ kind: 'ERROR', code: 'MANUAL_FAIL', message: res.error ?? 'Manual edit failed' }),
            );
          }
          return;
        }
        if (intent.kind === 'REQUEST_UNDO') {
          const targetRoom = [...roomManager.rooms.values()].find(
            (r) => r.state?.matchId === intent.matchId || r.roomId === roomId,
          );
          if (targetRoom) {
            if (viewer !== 'p0') {
              socket.send(
                JSON.stringify({
                  kind: 'ERROR',
                  code: 'HOST_ONLY',
                  message: 'Only the player who started the room can go back a state.',
                }),
              );
              return;
            }
            roomManager.requestUndo(targetRoom.roomId, viewer);
          }
          return;
        }
        if (intent.kind === 'RESPOND_UNDO') {
          const targetRoom = [...roomManager.rooms.values()].find(
            (r) => r.state?.matchId === intent.matchId || r.roomId === roomId,
          );
          if (targetRoom && viewer !== 'spectator') {
            roomManager.respondUndo(targetRoom.roomId, viewer, intent.accept);
          }
          return;
        }
        if (intent.kind === 'REQUEST_RESYNC') {
          const targetRoom = [...roomManager.rooms.values()].find(
            (r) => r.state?.matchId === intent.matchId || r.roomId === roomId,
          );
          if (targetRoom) {
            const view = roomManager.getViewForViewer(targetRoom.roomId, viewer);
            if (view) socket.send(JSON.stringify({ kind: 'STATE_SYNC', view }));
          }
          return;
        }
        if (intent.kind === 'CHAT') {
          const targetRoom = roomManager.rooms.get(intent.roomId);
          if (targetRoom) {
            roomManager.broadcastChat(targetRoom, playerName, intent.message, intent.emote);
          }
          return;
        }
        if (intent.kind === 'REMATCH') {
          const targetRoom = roomManager.rooms.get(intent.roomId);
          if (targetRoom) {
            roomManager.startMatch(targetRoom.roomId);
          }
        }
      } catch (e) {
        socket.send(
          JSON.stringify({ kind: 'ERROR', code: 'WS_EXCEPTION', message: String(e) }),
        );
      }
    });

    socket.on('close', () => {
      for (const r of roomManager.rooms.values()) {
        r.sockets.delete(socket);
      }
    });
  });

  return { app, db, roomManager };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const port = Number(process.env['PORT'] ?? '4000');
  const host = process.env['HOST'] ?? '0.0.0.0';
  const { app } = await buildServer();
  await app.listen({ port, host });
  console.log(`[vanguard-server] Authoritative game & pipeline server listening on http://${host}:${port}`);
}
