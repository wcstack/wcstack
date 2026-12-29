/** 偽の時計。時刻は、試験が進めたときだけ進む。setTimeout などの差し替えは、使う側がする。 */
export class Clock {
  now = 0;
  private ids = 0;
  /** 待っているもの。at は、次に呼ぶ時刻。 */
  readonly timers = new Map<number, { at: number; readonly every: number | null; run(): void }>();
  readonly setTimeout = (run: () => void, ms = 0): number => this.add(run, ms, null);
  readonly setInterval = (run: () => void, ms = 0): number => this.add(run, ms, ms);
  readonly clear = (id: number): void => { this.timers.delete(id); };
  private add(run: () => void, ms: number, every: number | null): number {
    this.timers.set(++this.ids, { at: this.now + ms, every, run });
    return this.ids;
  }
  /** 次に呼ぶ時刻。待っているものが無ければ Infinity。 */
  get next(): number { return Math.min(...[...this.timers.values()].map(({ at }) => at)); }
  /** 次のものの時刻まで進め、それを呼ぶ。 */
  fire(): void {
    const [id, timer] = [...this.timers].find(([, { at }]) => at === this.next)!;
    this.now = timer.at;
    if (timer.every === null) this.timers.delete(id); else timer.at += timer.every;
    timer.run();
  }
}
