// The Agent's files, held in memory. Each visitor starts empty and a reload clears them.
const files = new Map<string, string>();

export const existsSync = (path: string): boolean => files.has(path);

export function readFileSync(path: string): string {
  const text = files.get(path);
  if (text === undefined) throw new Error(`ENOENT: no such file, open '${path}'`);
  return text;
}

export function writeFileSync(path: string, text: string): void {
  files.set(path, text);
}

export function appendFileSync(path: string, text: string): void {
  files.set(path, (files.get(path) ?? "") + text);
}

export function mkdirSync(): void {}

export const readdirSync = (): never[] => [];
