/** 偽の Permissions API。答えは、試験が answer() を呼ぶまで来ない。 */
class Status extends EventTarget {
  readonly listeners = new Set<unknown>();
  constructor(readonly owner: Permissions) { super(); }
  get state(): string { return this.owner.state; }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners.add(args[1]); super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners.delete(args[1]); super.removeEventListener(...args); }
}
export class Permissions {
  /** サイトの設定。 */
  state: "granted" | "denied" = "granted";
  /** まだ答えていない問い合わせ。 */
  readonly asked: { readonly name: string; resolve(status: Status): void; reject(error: Error): void }[] = [];
  private readonly statuses: Status[] = [];
  /** 付いたままの change の受け手の数。 */
  get listeners(): number { return this.statuses.reduce((n, { listeners }) => n + listeners.size, 0); }
  readonly query = ({ name }: { name: string }): Promise<Status> => new Promise((resolve, reject) => { this.asked.push({ name, resolve, reject }); });
  answer(): void {
    const status = new Status(this);
    this.statuses.push(status);
    this.asked.shift()!.resolve(status);
  }
  /** 利用者がサイトの設定を変えた。 */
  flip(): void {
    this.state = this.state === "granted" ? "denied" : "granted";
    for (const status of this.statuses) status.dispatchEvent(new Event("change"));
  }
}
