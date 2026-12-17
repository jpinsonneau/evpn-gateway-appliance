// Parser for the e2e lane's ansible.log (the default ansible callback output that
// entrypoint_e2e.sh tee's per scenario), plus harness ">>" markers.
//
// The log has no timestamps, so the replayer synthesizes pacing (see replay.mjs).
// Recognized shapes:
//   >> marker text
//   PLAY [name] ********
//   TASK [name] ******** / RUNNING HANDLER [name] ********
//   ok|changed|failed|fatal|skipping|ignored: [host] / [host -> delegate(ip)] => (item=X) => {...}
//   FAILED - RETRYING: [host -> delegate]: task (n retries left).
//   PLAY RECAP *** followed by "host : ok=x changed=y ..." lines
//
// Host strings are normalized: "relay-a -> appliance-b(172.20.20.12)" becomes
// { host: 'relay-b'... } -- wait, no: host is the run host, delegate is where it ran.

const ANSI = /\u001b\[[0-9;]*m/g;

export function stripAnsi(line) {
  return line.replace(ANSI, '');
}

const PLAY_RE = /^PLAY \[(?<name>.+)\]\s*\**$/;
const TASK_RE = /^(?:TASK|RUNNING HANDLER) \[(?<name>.+)\]\s*\**$/;
const RESULT_RE = /^(?<status>ok|changed|failed|fatal|skipping|ignored|rescued):\s\[(?<host>[^\]]+)\]/;
const RETRY_RE = /^FAILED - RETRYING: \[(?<host>[^\]]+)\]: (?<task>.*) \((?<left>\d+) retries? left\)\./;
const RECAP_RE = /^(?<host>\S+)\s*:\s*(?<rest>ok=\d+.*)$/;
const MARKER_RE = /^>> (?<text>.*)$/;

// "relay-a -> appliance-b(172.20.20.12)" -> { host: 'relay-a', delegate: 'appliance-b' }
// "appliance-a(172.20.20.11)"            -> { host: 'appliance-a', delegate: null }
export function splitHost(hostRaw) {
  let host = hostRaw;
  let delegate = null;
  const arrow = hostRaw.indexOf('->');
  if (arrow >= 0) {
    delegate = cleanHostname(hostRaw.slice(arrow + 2).trim());
    host = hostRaw.slice(0, arrow).trim();
  }
  host = cleanHostname(host);
  return { host, delegate };
}

function cleanHostname(h) {
  // strip trailing "(172.20.20.11)" address annotation
  return h.replace(/\(\S+\)$/, '').trim();
}

// Stateful parse: recap lines and multi-line results ("=> {") are folded.
export function parseLine(line, state) {
  line = stripAnsi(line);
  if (!line) return null;

  const marker = line.match(MARKER_RE);
  if (marker) return { type: 'marker', text: marker.groups.text };

  if (state?.inRecap) {
    if (RECAP_RE.test(line)) {
      return { type: 'recap', host: line.match(RECAP_RE).groups.host, line };
    }
    state.inRecap = false;
  }
  if (/^PLAY RECAP\s*\**$/.test(line)) {
    if (state) state.inRecap = true;
    return { type: 'play-recap' };
  }

  const retry = line.match(RETRY_RE);
  if (retry) {
    const { host, delegate } = splitHost(retry.groups.host);
    return { type: 'retry', host, delegate, task: retry.groups.task, retriesLeft: Number(retry.groups.left) };
  }

  const result = line.match(RESULT_RE);
  if (result) {
    const { host, delegate } = splitHost(result.groups.host);
    const itemMatch = line.match(/=> \(item=(?<item>[^)]*)\)/);
    return {
      type: 'result',
      status: result.groups.status,
      host,
      delegate,
      item: itemMatch ? itemMatch.groups.item : null,
      line,
    };
  }

  const play = line.match(PLAY_RE);
  if (play) return { type: 'play', name: play.groups.name.trim() };

  const task = line.match(TASK_RE);
  if (task) return { type: 'task', name: task.groups.name.trim() };

  return null;
}

// A short, human-friendly label for a task: drop the "collection.role :" prefix.
export function taskLabel(name) {
  const idx = name.lastIndexOf(' : ');
  return idx >= 0 ? name.slice(idx + 3) : name;
}

// Group repeated result items into one view row per (task, host) is the UI's job;
// here we only parse. Parse a whole file into an event list.
export function parseLog(text) {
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
