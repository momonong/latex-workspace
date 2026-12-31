'use strict'
// Disposable loopback fixture only. No provider, credentials, tool calls or request logs.
const http = require('node:http')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const zlib = require('node:zlib')

const before = 'three circles with a common center'
const maxBytes = 2 * 1024 * 1024

async function readBody(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > maxBytes) throw new Error('size')
    chunks.push(chunk)
  }
  let body = Buffer.concat(chunks)
  const encoding = req.headers['content-encoding'] ?? 'identity'
  if (encoding !== 'identity') {
    const decoder = new Map([
      ['gzip', zlib.gunzipSync], ['br', zlib.brotliDecompressSync], ['zstd', zlib.zstdDecompressSync],
    ]).get(encoding)
    if (!decoder) throw new Error('encoding')
    body = decoder(body, { maxOutputLength: maxBytes })
  }
  return JSON.parse(body.toString('utf8'))
}

// Only actual user text qualifies. Ignore system instructions, tool schemas and metadata.
function containsFixture(input) {
  if (typeof input === 'string') return input.includes(before)
  return Array.isArray(input) && input.some(message => {
    if (message?.role !== 'user') return false
    const parts = message.content
    if (typeof parts === 'string') return parts.includes(before)
    return Array.isArray(parts) && parts.some(part =>
      ['text', 'input_text'].includes(part?.type) && typeof part.text === 'string' && part.text.includes(before))
  })
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

function stream(res, events) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  for (const event of events) res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  res.end()
}

function responses(res, text) {
  const response = { id: 'resp_' + randomUUID(), object: 'response', created_at: Math.floor(Date.now() / 1000),
    status: 'in_progress', output: [], error: null, incomplete_details: null }
  const item = { id: 'msg_' + randomUUID(), type: 'message', role: 'assistant', status: 'in_progress', content: [] }
  const part = { type: 'output_text', annotations: [], text: '' }
  const complete = { ...item, status: 'completed', content: [{ ...part, text }] }
  const slot = { item_id: item.id, output_index: 0, content_index: 0 }
  const usage = { input_tokens: 32, output_tokens: 32, total_tokens: 64,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } }
  stream(res, [
    { type: 'response.created', response },
    { type: 'response.in_progress', response },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.content_part.added', ...slot, part },
    { type: 'response.output_text.delta', ...slot, delta: text },
    { type: 'response.output_text.done', ...slot, text },
    { type: 'response.content_part.done', ...slot, part: complete.content[0] },
    { type: 'response.output_item.done', output_index: 0, item: complete },
    { type: 'response.completed', response: { ...response, status: 'completed', output: [complete], usage } },
  ].map((event, sequence_number) => ({ ...event, sequence_number })))
}

function messages(res, text, streaming) {
  const message = { id: 'msg_' + randomUUID(), type: 'message', role: 'assistant', model: 'claude-sonnet-4-6',
    content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 32, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }
  const stop = { stop_reason: 'end_turn', stop_sequence: null }
  if (!streaming) return json(res, 200, { ...message, ...stop, content: [{ type: 'text', text }],
    usage: { ...message.usage, output_tokens: 32 } })
  stream(res, [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: stop, usage: { output_tokens: 32 } },
    { type: 'message_stop' },
  ])
}

exports.start = async () => {
  const calls = []
  const server = http.createServer({ requestTimeout: 15000 }, async (req, res) => {
    try {
      if (req.method !== 'POST' || req.headers.host !== '127.0.0.1:' + server.address()?.port)
        return json(res, 403, {})
      const path = req.url.split('?')[0]
      if (path === '/v1/messages/count_tokens') return json(res, 200, { input_tokens: 32 })
      const codex = path === '/v1/responses' || path === '/responses'
      if (!codex && path !== '/v1/messages') return json(res, 404, {})
      const body = await readBody(req)
      if (process.env.LW_FIXTURE_DEBUG === "yes") console.log("Enabled fixture tools", (body.tools ?? []).map(t => t.name ?? t.type).slice(0,18))
      if (!containsFixture(codex ? body.input : body.messages))
        return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: 'Synthetic input required' } })
      const after = codex ? 'three concentric circles' : 'three circles sharing a center'
      const text = JSON.stringify({ edits: [{ before, after }], summary: 'Revised the description.' })
      calls.push(codex ? 'codex' : 'claude')
      if (codex) responses(res, text)
      else messages(res, text, body.stream === true)
    } catch {
      if (res.headersSent) res.destroy()
      else json(res, 400, {})
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    calls,
    async close() {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
}
