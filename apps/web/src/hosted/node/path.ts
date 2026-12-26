export function resolve(...parts: string[]): string {
  const out: string[] = [];
  for (const part of parts.reduce((base, next) => (next.startsWith("/") ? next : `${base}/${next}`), "/").split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return `/${out.join("/")}`;
}

export const dirname = (path: string): string => resolve(path, "..");
