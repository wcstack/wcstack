import { describe, it, expect } from "vitest";
import { EMPTY_QUEUE, foldQueue, counterRows } from "../../public/js/queue/fold.js";

const snap = { event: "snapshot", data: { current: [{ counter: 1, number: null }, { counter: 2, number: 7 }], last: [{ counter: 2, number: 7, at: "t" }], waiting: 3 } };

describe("foldQueue", () => {
  it("a snapshot replaces everything and bumps the counters version", () => {
    const q = foldQueue(EMPTY_QUEUE, snap);
    expect(q).toMatchObject({ waiting: 3, countersVersion: 1, connected: true, everConnected: true, snapshots: 1 });
    expect(q.current).toEqual([{ counter: 1, number: null }, { counter: 2, number: 7 }]);
  });
  it("a call updates its counter and the last five", () => {
    let q = foldQueue(EMPTY_QUEUE, snap);
    for (let n = 10; n < 17; n++) q = foldQueue(q, { event: "call", data: { counter: 1, number: n, at: `t${n}` } });
    expect(q.current[0]).toEqual({ counter: 1, number: 16 });
    expect(q.last.map((c) => c.number)).toEqual([16, 15, 14, 13, 12]);
  });
  it("waiting and counters events", () => {
    let q = foldQueue(EMPTY_QUEUE, snap);
    q = foldQueue(q, { event: "waiting", data: { count: 9 } });
    expect(q.waiting).toBe(9);
    expect(foldQueue(q, { event: "waiting", data: { count: 9 } })).toBe(q); // no change, same object
    expect(foldQueue(q, { event: "counters", data: {} }).countersVersion).toBe(2);
  });
  it("connection changes: 再接続中 after a drop, caught up by the next snapshot", () => {
    let q = foldQueue(EMPTY_QUEUE, snap);
    q = foldQueue(q, { type: "connection", connected: false });
    expect(q).toMatchObject({ connected: false, everConnected: true });
    q = foldQueue(q, { ...snap, data: { ...snap.data, waiting: 0 } });
    expect(q).toMatchObject({ connected: true, waiting: 0, snapshots: 2 });
  });
  it("stays bounded over a day of calls", () => {
    let q = foldQueue(EMPTY_QUEUE, snap);
    for (let n = 0; n < 20000; n++) q = foldQueue(q, { event: "call", data: { counter: (n % 6) + 1, number: n, at: "t" } });
    expect(q.last).toHaveLength(5);
    expect(q.current.length).toBeLessThanOrEqual(6);
  });
  it("counterRows joins names and numbers", () => {
    const q = foldQueue(EMPTY_QUEUE, snap);
    expect(counterRows([{ id: 2, name: "B" }], q)).toEqual([{ id: 2, name: "B", number: 7 }]);
  });
});
