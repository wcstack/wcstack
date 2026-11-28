// The queue as one value, folded from the SSE events. Shared by the display (signals) and the control page (state).
// Bounded: six counters, the last five calls, one count — it does not grow over a day.

/**
 * @typedef {{ counter: number, number: number | null }} Current
 * @typedef {{ counter: number, number: number, at: string }} Call
 * @typedef {{ current: Current[], last: Call[], waiting: number, countersVersion: number,
 *   connected: boolean, everConnected: boolean, snapshots: number }} Queue
 */

export const EMPTY_QUEUE = /** @type {Queue} */ (Object.freeze({
  current: /** @type {Current[]} */ (Object.freeze([])),
  last: /** @type {Call[]} */ (Object.freeze([])),
  waiting: 0,
  countersVersion: 0,
  connected: false,
  everConnected: false,
  snapshots: 0,
}));

/**
 * @param {Queue} acc
 * @param {{ type: "connection", connected: boolean } | { type?: "message", event: string, data: any }} ev
 * @returns {Queue}
 */
export function foldQueue(acc, ev) {
  if (!ev) return acc;
  if (ev.type === "connection") {
    if (acc.connected === !!ev.connected) return acc;
    return { ...acc, connected: !!ev.connected, everConnected: acc.everConnected || !!ev.connected };
  }
  const data = ev.data ?? {};
  switch (ev.event) {
    case "snapshot":
      // a snapshot arrives on every (re)connect: catch up, and read the counter names again
      return {
        ...acc,
        current: (data.current ?? []).map((c) => ({ counter: Number(c.counter), number: c.number ?? null })),
        last: (data.last ?? []).slice(0, 5).map((c) => ({ counter: Number(c.counter), number: Number(c.number), at: String(c.at) })),
        waiting: Number(data.waiting ?? 0),
        countersVersion: acc.countersVersion + 1,
        snapshots: acc.snapshots + 1,
        connected: true,
        everConnected: true,
      };
    case "call": {
      const counter = Number(data.counter);
      const number = Number(data.number);
      const found = acc.current.some((c) => c.counter === counter);
      return {
        ...acc,
        current: found ? acc.current.map((c) => (c.counter === counter ? { counter, number } : c)) : [...acc.current, { counter, number }],
        last: [{ counter, number, at: String(data.at) }, ...acc.last].slice(0, 5),
      };
    }
    case "waiting":
      return acc.waiting === Number(data.count) ? acc : { ...acc, waiting: Number(data.count) };
    case "counters":
      return { ...acc, countersVersion: acc.countersVersion + 1 };
    default:
      return acc;
  }
}

/** counters list + queue → rows for the screen */
export function counterRows(counters, queue) {
  return (counters ?? []).map((c) => {
    const cur = queue.current.find((x) => x.counter === c.id);
    return { id: c.id, name: c.name, number: cur?.number ?? null };
  });
}

export function counterName(counters, id) {
  return (counters ?? []).find((c) => c.id === id)?.name ?? `${id}番窓口`;
}
