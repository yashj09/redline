export function execFileSync(command: string): never {
  throw new Error(`Cannot run ${command} in a browser`);
}
