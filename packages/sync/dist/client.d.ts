interface SyncClientOptions {
    /** What the server's `access.room` is given, asked at each connection. The query of the page's address, when it is left out. */
    params?: () => string | Record<string, string> | URLSearchParams;
}
declare function installSync({ params }?: SyncClientOptions): void;

export { installSync };
export type { SyncClientOptions };
