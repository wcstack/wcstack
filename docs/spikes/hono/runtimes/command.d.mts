// The types of command.mjs, for the apps' TypeScript that imports it (server.workers.ts).
export const RUNTIME: string;
export function binary(name: string): string;
export function wranglerCli(): string;
export function serverCommand(appDir: string, extra?: string[]): [string, string[]];
