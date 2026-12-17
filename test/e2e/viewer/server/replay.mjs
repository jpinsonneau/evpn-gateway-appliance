// Replay engine: turns a parsed event list into a paced stream the UI folds into
// graph state, with pause / speed / seek controls. Also supports tailing a live
// ansible.log (the file entrypoint_e2e.sh tee's during a run).
//
// The log has no timestamps, so pacing is synthesized per event type and scaled
// by the speed factor. Retries get a longer beat -- they are the visible
// "waiting for convergence" moments.

import fs from 'node:fs';
import { parseLine, taskLabel } from './parse.mjs';
import { createCtx, actionsFor } from './rules.mjs';

const BASE_DELAY = {
  marker: 350,
  play: 500,
  task: 220,
  result: 60,
  retry: 900,
  'play-recap': 40,
  recap: 40,
};

export class Replayer {
  constructor({ topology, speed = 60, mode = 'replay' }) {
    this.topology = topology;
    this.speed = speed;
    this.mode = mode;
    this.events = [];
    this.subscribers = new Set();
    this.cursor = 0;
    this.running = false;
    this.paused = false;
    this.timer = null;
    this.resetCtx();
  }

  resetCtx() {
    this.ctx = createCtx(this.topology);
  }

  loadEvents(events) {
    this.events = events;
    this.cursor = 0;
    this.resetCtx();
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  emit(msg) {
    for (const fn of this.subscribers) fn(msg);
  }

  snapshotActions(from = 0) {
    // Fold events [from, end) through a fresh ctx, returning the actions --
    // used for seek (the client re-folds from a reset).
    const ctx = createCtx(this.topology);
    const out = [];
    for (const ev of this.events.slice(from)) out.push(...actionsFor(ev, ctx));
    return out;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.emit({ type: 'reset', count: this.events.length });
    this.tick();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  control(op, arg) {
    switch (op) {
      case 'pause':
        this.paused = true;
        break;
      case 'resume':
        this.paused = false;
        if (this.running) this.schedule(0);
        break;
      case 'speed':
        this.speed = Math.max(1, Number(arg) || 1);
        break;
      case 'restart':
        this.cursor = 0;
        this.resetCtx();
        this.emit({ type: 'reset', count: this.events.length });
        this.paused = false;
        if (this.running) this.schedule(0);
        break;
      case 'seek': {
        const target = Math.max(0, Math.min(Number(arg) || 0, this.events.length));
        // Re-fold state after the seek point: re-emit every event up to target
        // as a burst, then continue paced playback.
        this.cursor = 0;
        this.resetCtx();
        this.emit({ type: 'reset', count: this.events.length, burst: true });
        let i = 0;
        for (; i < target; i++) this.emitEvent(i);
        this.cursor = target;
        if (!this.paused && this.running) this.schedule(0);
        break;
      }
    }
    this.emit({ type: 'status', paused: this.paused, speed: this.speed, cursor: this.cursor, count: this.events.length });
  }

  emitEvent(i) {
    const ev = this.events[i];
    const actions = actionsFor(ev, this.ctx);
    this.cursor = i + 1;
    this.emit({ type: 'event', index: i, event: ev, actions });
  }

  schedule(baseDelayMs) {
    if (this.timer) clearTimeout(this.timer);
    const delay = baseDelayMs / this.speed;
    this.timer = setTimeout(() => this.tick(), delay);
  }

  tick() {
    if (!this.running || this.paused) return;
    if (this.cursor >= this.events.length) {
      this.emit({ type: 'done' });
      return;
    }
    const i = this.cursor;
    this.emitEvent(i);
    const ev = this.events[i];
    const base = BASE_DELAY[ev.type] ?? 150;
    this.schedule(base);
  }
}

// Parse a full log file into events.
export function loadLogFile(path) {
  const text = fs.readFileSync(path, 'utf8');
  const state = { inRecap: false };
  const events = [];
  let currentTask = null;
  let currentPlay = null;
  for (const raw of text.split('\n')) {
    const ev = parseLine(raw, state);
    if (!ev) continue;
    if (ev.type === 'task') currentTask = ev.name;
    if (ev.type === 'play') {
      currentPlay = ev.name;
      currentTask = null;
    }
    ev.task = currentTask ? taskLabel(currentTask) : null;
    ev.play = currentPlay;
    events.push(ev);
  }
  return events;
}

// Live-tail mode: a Replayer whose queue grows as the log is written.
export class Tailer extends Replayer {
  constructor(opts) {
    super(opts);
    this.logPath = opts.logPath;
    this.offset = 0;
    this.state = { inRecap: false };
    this.currentTask = null;
    this.currentPlay = null;
    this.watcher = null;
  }

  start() {
    this.running = true;
    this.emit({ type: 'reset', count: 0, tail: true });
    this.poll();
    this.watcher = fs.watchFile(this.logPath, { interval: 1000 }, () => this.poll());
  }

  stop() {
    fs.unwatchFile(this.logPath);
    super.stop();
  }

  poll() {
    let text;
    try {
      const fd = fs.openSync(this.logPath, 'r');
      const stat = fs.fstatSync(fd);
      if (stat.size <= this.offset) {
        fs.closeSync(fd);
        return;
      }
      const buf = Buffer.alloc(stat.size - this.offset);
      fs.readSync(fd, buf, 0, buf.length, this.offset);
      fs.closeSync(fd);
      text = buf.toString('utf8');
      this.offset = stat.size;
    } catch {
      return; // file not there (yet); watchFile will retry
    }
    for (const raw of text.split('\n')) {
      const ev = parseLine(raw, this.state);
      if (!ev) continue;
      if (ev.type === 'task') this.currentTask = ev.name;
      if (ev.type === 'play') {
        this.currentPlay = ev.name;
        this.currentTask = null;
      }
      ev.task = this.currentTask ? taskLabel(this.currentTask) : null;
      ev.play = this.currentPlay;
      this.events.push(ev);
      this.emitEvent(this.events.length - 1);
    }
    this.emit({ type: 'status', paused: false, speed: 1, cursor: this.cursor, count: this.events.length });
  }
}
