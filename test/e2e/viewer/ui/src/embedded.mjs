// Embedded player for standalone exports: same pacing/controls as the live
// server's replayer (shared pure Pacer), fed from the journal baked into the
// page. Emits the same message shapes the SSE stream sends.

import { Pacer } from '../../server/pacing.mjs';
import { EMBED } from './api.js';

export class EmbeddedViewer {
  constructor() {
    if (!EMBED) throw new Error('no embedded run in this page');
    this.pacer = new Pacer({ speed: 60 });
    this.pacer.events = EMBED.journal.map((m) => m.event);
    this.subscriber = () => {};
    this.pacer.onMessage = (msg) => {
      if (msg.type === 'event') {
        msg.actions = EMBED.journal[msg.index]?.actions ?? [];
      }
      this.subscriber(msg);
    };
  }

  subscribe(fn) {
    this.subscriber = fn;
    return () => (this.subscriber = () => {});
  }

  start() {
    this.pacer.start();
  }

  control(op, arg) {
    this.pacer.control(op, arg);
  }

  get paused() {
    return this.pacer.paused;
  }
  get speed() {
    return this.pacer.speed;
  }
  get cursor() {
    return this.pacer.cursor;
  }
  get count() {
    return this.pacer.count ?? EMBED.journal.length;
  }
}
