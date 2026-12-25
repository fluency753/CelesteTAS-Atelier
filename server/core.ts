// What everything on the server uses: refusals, hashes, and numbers for new things.
import { createHash, randomBytes } from 'node:crypto'

export class Problem extends Error {
  constructor(
    public code: string,
    public status = 422,
    public details: Record<string, unknown> = {},
  ) {
    super(code)
  }
}
export function check(
  value: unknown,
  code = 'INVALID_INPUT',
  status = 422,
  details: Record<string, unknown> = {},
): asserts value {
  if (!value) throw new Problem(code, status, details)
}
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const uid = (prefix: string) => prefix + '_' + randomBytes(9).toString('base64url')
export const now = () => new Date().toISOString()
