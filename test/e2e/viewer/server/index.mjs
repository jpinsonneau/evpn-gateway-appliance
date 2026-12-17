// EGA e2e topology viewer -- server.
//
// Serves the UI and a small API:
//   GET  /api/topologies                     curated + auto-discovered labs
//   GET  /api/topology/:id                   nodes/links model for the canvas
//   GET  /api/stream                         SSE: replay/tail/ARA events + actions
//   POST /api/source   {mode, logPath, topologyId, speed, araUrl}
//   POST /api/control  {op: pause|resume|speed|seek|restart, arg?}
//   GET  /api/status
//
// Modes:
//   replay  pace through a finished ansible.log at a chosen speed (default 60x)
//   tail    follow an ansible.log while the lane is running (1x, no synthesis)
//   ara     poll a running ARA API server (see README for enabling the callback)
//
// Usage:
//   node index.mjs --topology multihoming-ha --log /path/to/ansible.log [--speed 120]
//   node index.mjs --topology multihoming-ha --tail /path/to/ansible.log
//   node index.mjs --topology multihoming-ha --ara http://127.0.0.1:8000
//   node index.mjs   # idle; pick a source from the UI

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTopologies, getTopology } from './topology.mjs';
import { Replayer, Tailer, loadLogFile } from './replay.mjs';
import { AraLive } from './ara.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const UI_DIST = path.resolve(here, '..', 'ui', 'dist');

function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const PORT = Number(arg('port', 8899));
const app = express();
app.use(express.json());

let source = null;
let currentMode = 'idle';

function setSource(newSource) {
  if (source) {
    source.stop?.();
    for (const fn of [...source.subscribers]) source.unsubscribe?.(fn);
  }
  source = newSource;
  return source;
}

app.get('/api/topologies', (_req, res) => {
  res.json(listTopologies());
});

app.get('/api/topology/:id', (req, res) => {
  const topo = getTopology(req.params.id);
  if (!topo) return res.status(404).json({ error: 'unknown topology' });
  res.json(topo);
});

function startSource({ mode, logPath, topologyId, speed, araUrl }) {
  const topo = getTopology(topologyId) ?? getTopology('multihoming-ha');
  if (!topo) throw new Error('no topology available');
  if (source) source.stop?.();
  source = null;
  currentMode = mode ?? 'replay';

  // Journal every event/reset message so SSE clients that connect after the
  // run started (or reload the page) can catch up instantly.
  const journal = [];
  const patched = (s) => {
    const origEmit = s.emit.bind(s);
    s.emit = (msg) => {
      if (msg.type === 'event' || msg.type === 'reset') journal.push(msg);
      origEmit(msg);
    };
    s.journal = journal;
    return s;
  };

  if (mode === 'tail') {
    if (!fs.existsSync(logPath)) throw new Error(`log not found: ${logPath}`);
    const t = new Tailer({ topology: topo, speed: 1, logPath });
    source = patched(t);
    t.start();
  } else if (mode === 'ara') {
    const ara = new AraLive({ baseUrl: araUrl, topology: topo });
    source = patched(ara);
    ara.start().catch((e) => {
      ara.emit({ type: 'error', message: String(e.message ?? e) });
    });
  } else {
    const events = loadLogFile(logPath);
    const r = new Replayer({ topology: topo, speed: speed ?? 60 });
    r.loadEvents(events);
    source = patched(r);
    r.start();
  }
  return { mode: currentMode, count: source.events?.length ?? null };
}

// SSE stream of everything the source emits. Status and reset messages are
// stamped with the active mode so the UI can switch views.
app.get('/api/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(': connected\n\n');
  const send = (msg) => res.write(`data: ${JSON.stringify(msg)}\n\n`);
  const heartbeat = setInterval(() => res.write(': hb\n\n'), 15000);
  req.on('close', () => clearInterval(heartbeat));
  if (!source) {
    send({ type: 'idle' });
    return;
  }
  const unsub = source.subscribe((msg) => {
    if (msg.type === 'status' || msg.type === 'reset') send({ ...msg, mode: currentMode });
    else send(msg);
  });
  // Late joiner: catch up on everything already emitted, then stream live.
  if (Array.isArray(source.journal) && source.journal.length > 0) {
    send({ type: 'reset', mode: currentMode, count: source.events?.length ?? null, burst: true });
    for (const m of source.journal) send({ ...m, mode: currentMode });
  }
  req.on('close', () => unsub());
});

app.post('/api/source', (req, res) => {
  try {
    const info = startSource(req.body ?? {});
    res.json(info);
  } catch (e) {
    res.status(400).json({ error: String(e.message ?? e) });
  }
});

app.post('/api/control', (req, res) => {
  if (!source?.control) return res.status(409).json({ error: 'no controllable source' });
  const { op, arg: argVal } = req.body ?? {};
  source.control(op, argVal);
  res.json({ ok: true });
});

app.get('/api/status', (_req, res) => {
  if (!source) return res.json({ mode: 'idle' });
  res.json({
    mode: source instanceof Tailer ? 'tail' : source instanceof AraLive ? 'ara' : 'replay',
    paused: source.paused ?? false,
    speed: source.speed,
    cursor: source.cursor,
    count: source.events?.length ?? null,
  });
});

// Serve the built UI (npm run build in ui/). In dev, run vite (ui/) which
// proxies /api here.
if (fs.existsSync(UI_DIST)) {
  app.use(express.static(UI_DIST));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(UI_DIST, 'index.html')));
} else {
  app.get('/', (_req, res) => res.send('UI not built: run `npm run build` in test/e2e/viewer/ui, or use `npm run dev` there.'));
}

const boot = arg('topology') || arg('log') || arg('tail') || arg('ara') ? 'cli' : null;
if (boot === 'cli') {
  const mode = arg('ara') ? 'ara' : arg('tail') ? 'tail' : 'replay';
  startSource({
    mode,
    logPath: arg('log') ?? arg('tail'),
    topologyId: arg('topology'),
    speed: Number(arg('speed', 60)),
    araUrl: arg('ara'),
  });
}

app.listen(PORT, () => {
  console.log(`ega-e2e-viewer: http://127.0.0.1:${PORT}`);
  if (!source) console.log('  no source selected; pick one from the UI');
});
