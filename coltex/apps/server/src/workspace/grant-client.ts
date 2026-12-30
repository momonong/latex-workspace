// LaTeX Workspace · no network credentials or HTTP proxy in the shared server.
import { createConnection } from 'node:net'
import { z } from 'zod'

const grant = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  expiresAt: z.iso.datetime(), model: z.literal('gpt-5.4-mini-2026-03-17'),
  capMicros: z.int().positive().max(100_000_000), holdMicros: z.literal(100_000),
})
const result = z.strictObject({
  text: z.string().trim().min(1).max(32768), costMicros: z.int().positive().max(100_000),
})

// One newline-delimited JSON request per connection, with an absolute deadline.
// There is deliberately no environment override and no retry on an ambiguous write.
function exchange(message: object, deadline: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = createConnection('/run/latex-workspace-gpt/writing.sock')
    const fail = () => {
      socket.destroy()
      reject(new Error('Writing unavailable'))
    }
    const timer = setTimeout(fail, deadline)
    const chunks: Buffer[] = []
    let bytes = 0
    socket.once('connect', () => socket.write(JSON.stringify(message) + '\n'))
    socket.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 131072) return fail()
      chunks.push(chunk)
    })
    socket.once('error', fail)
    socket.once('close', () => clearTimeout(timer))
    socket.once('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch { fail() }
    })
  })
}

export async function getGrant(): Promise<{ id: string; model: string; capMicros: number; holdMicros: number; expiresAt: string } | null> {
  try {
    const info = grant.parse(await exchange({ op: 'status' }, 2500))
    if (Date.parse(info.expiresAt) > Date.now()) return info
  } catch { /* Missing, malformed or inactive sidecar. Never dispatch. */ }
  return null
}

export async function generate(input: { grantId: string; requestId: string; instruction: string; text: string }) {
  return result.parse(await exchange({ ...input, op: 'write' }, 65_000))
}
