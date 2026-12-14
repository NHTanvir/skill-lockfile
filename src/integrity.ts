import { createHash } from "node:crypto";

export interface FileBytes {
  path: string;
  bytes: Buffer;
}

export const hashBytes = (bytes: Buffer): string =>
  `sha256-${createHash("sha256").update(bytes).digest("base64")}`;

/** sha256 over the sorted "path, size, bytes" of every file, as "sha256-<base64>". */
export function integrityOf(files: FileBytes[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(`${file.path}\0${file.bytes.length}\0`);
    hash.update(file.bytes);
  }
  return `sha256-${hash.digest("base64")}`;
}
