import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const secret = /"(password|current|next|code|token|identityToken|idToken|authorization)"\s*:\s*"[^"]*"/gi;

export function logError(path: string, status: number, detail: string) {
  const line = JSON.stringify({
    at: new Date().toISOString(),
    path,
    status,
    detail: detail.replace(secret, '"$1":"[redacted]"'),
  });
  appendFileSync(join(process.cwd(), 'data', 'errors.log'), `${line}\n`);
}
