import type { Request } from 'express';

// Who is signed in. Return only fields that are safe to send to the browser.
// With a login feature, call it here.
export async function getUser(_req: Request): Promise<{ name: string; role?: string } | null> {
  return null;
}
