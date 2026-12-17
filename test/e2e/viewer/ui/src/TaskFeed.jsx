// The live event feed: plays, tasks, results, retries and harness markers as
// they stream from the replay/tail/ARA source.

import React from 'react';
import { feedRows } from './state.js';

const statusClass = {
  ok: 'ega-feed-result-ok',
  changed: 'ega-feed-result-changed',
  failed: 'ega-feed-result-failed',
  fatal: 'ega-feed-result-failed',
  skipping: 'ega-feed-result-skipping',
  ignored: 'ega-feed-result-skipping',
  rescued: 'ega-feed-result-skipping',
};

export const TaskFeed = ({ events, currentTask }) => {
  const ref = React.useRef(null);
  const rows = React.useMemo(() => feedRows(events), [events]);

  React.useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  return (
    <div className="ega-feed" ref={ref}>
      {rows.map((r, i) => {
        switch (r.kind) {
          case 'play':
            return (
              <div key={i} className="ega-feed-row ega-feed-play">
                PLAY ▶ {r.name}
              </div>
            );
          case 'marker':
            return (
              <div key={i} className="ega-feed-row ega-feed-marker">
                » {r.name}
              </div>
            );
          case 'task':
            return (
              <div
                key={i}
                className={`ega-feed-row ega-feed-task${r.name === currentTask ? ' ega-current' : ''}`}
              >
                TASK {r.name}
              </div>
            );
          case 'result':
            return (
              <div key={i} className={`ega-feed-row ${statusClass[r.ev.status] ?? ''}`}>
                {r.ev.status}:{' '}
                <span className="ega-feed-host">[{r.ev.host}{r.ev.delegate ? ` -> ${r.ev.delegate}` : ''}]</span>
                {r.ev.item ? <span className="ega-feed-item"> (item={r.ev.item})</span> : null}
              </div>
            );
          case 'retry':
            return (
              <div key={i} className="ega-feed-row ega-feed-retry">
                ⟳ retrying on <span className="ega-feed-host">[{r.ev.host}]</span> — {r.ev.retriesLeft} left
              </div>
            );
          case 'recap':
            return (
              <div key={i} className="ega-feed-row ega-feed-result-ok">
                {r.ev.line}
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
};
