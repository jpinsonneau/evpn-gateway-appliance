// Client-side fold of the event/action stream into view state.
// Designed so the whole run can be replayed from scratch (seek): the state is a
// pure left fold over the messages the server emits.

export function createInitialState(topology) {
  const nodeStatus = {};
  for (const n of topology.nodes) nodeStatus[n.id] = 'unknown';
  return {
    nodeStatus,
    badges: {}, // nodeId -> { df: bool, crash: bool }
    edgeStatus: {}, // nodeId -> status of links touching the node
    overlayActive: false,
    events: [], // raw events for the feed/ribbon
    phases: [], // play boundaries: { name, startIndex }
    cursor: 0,
    count: 0,
    done: false,
  };
}

export function applyEvent(state, { index, event, actions }) {
  const s = { ...state, cursor: index + 1 };
  const nodeStatus = { ...s.nodeStatus };
  const badges = { ...s.badges };
  const edgeStatus = { ...s.edgeStatus };
  let overlayActive = s.overlayActive;

  for (const a of actions ?? []) {
    if (a.type === 'node') {
      nodeStatus[a.id] = a.status;
      if (a.status !== 'provisioning' && a.status !== 'unknown') edgeStatus[a.id] = a.status;
    } else if (a.type === 'edge') {
      edgeStatus[a.target] = a.status;
    } else if (a.type === 'badge') {
      const cur = badges[a.id] ?? {};
      badges[a.id] = { ...cur, [a.badge]: a.on };
    } else if (a.type === 'overlay') {
      overlayActive = a.active;
    }
  }

  const phases = [...s.phases];
  if (event.type === 'play') phases.push({ name: event.name, startIndex: index });

  s.nodeStatus = nodeStatus;
  s.badges = badges;
  s.edgeStatus = edgeStatus;
  s.overlayActive = overlayActive;
  s.phases = phases;
  // Cap memory: the feed only shows the tail, so keep the last 400 events.
  s.events = s.events.length > 400 ? [...s.events.slice(-399), event] : [...s.events, event];
  return s;
}

// Group the event tail into display rows: a task row followed by its results.
export function feedRows(events) {
  const rows = [];
  for (const ev of events) {
    if (ev.type === 'task') {
      rows.push({ kind: 'task', ev, name: ev.name });
    } else if (ev.type === 'result') {
      rows.push({ kind: 'result', ev });
    } else if (ev.type === 'retry') {
      rows.push({ kind: 'retry', ev });
    } else if (ev.type === 'marker') {
      rows.push({ kind: 'marker', ev, name: ev.text });
    } else if (ev.type === 'play') {
      rows.push({ kind: 'play', ev, name: ev.name });
    } else if (ev.type === 'recap') {
      rows.push({ kind: 'recap', ev });
    }
  }
  return rows;
}
