// The few node calls the scripts need (the project carries no @types/node).
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
}
declare module 'node:child_process' {
  export function execSync(cmd: string): { toString(): string };
}
