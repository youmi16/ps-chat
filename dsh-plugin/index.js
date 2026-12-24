/**
 * Photoshop 鲸鲸聊天面板的本机后端。
 *
 * 运行在 DSH Host 进程内，复用已经配置好的 DSH Agent Session、模型、技能和工具。
 * 只监听 127.0.0.1；所有会触发 Agent 的请求都要带随机 token。
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-ps-chat-host'
export const inject = ['sessionController']

const PLUGIN_DIR = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))
const REPO_ROOT = path.resolve(PLUGIN_DIR, '..')
const REPO_BRIDGE = path.join(REPO_ROOT, 'bridge', 'ps.cmd')
const LOCAL_BRIDGE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ps-chat', 'bridge', 'ps.cmd')
const BRIDGE = process.env.PS_CHAT_BRIDGE || (fs.existsSync(LOCAL_BRIDGE) ? LOCAL_BRIDGE : REPO_BRIDGE)
const STATE = process.env.PS_CHAT_DATA_DIR || path.join(os.homedir(), '.ps-chat')
const WORKSPACE = process.env.PS_CHAT_WORKSPACE || os.homedir()
const HOST = '127.0.0.1'
const PORT = Number(process.env.PS_CHAT_PORT) || 17899
const MAX_BODY = 256 * 1024
const WAIT_SLICE_MS = 20_000
const MAX_TURN_MS = 15 * 60 * 1000

function ensureState() {
  fs.mkdirSync(STATE, { recursive: true })
}

function log(...args) {
  try {
    ensureState()
    const line = args.map((arg) => {
      if (arg instanceof Error) return `${arg.name}: ${arg.stack || arg.message}`
      if (typeof arg === 'string') return arg
      try { return JSON.stringify(arg) } catch { return String(arg) }
    }).join(' ')
    fs.appendFileSync(path.join(STATE, 'host.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8')
  } catch {
    // 日志失败不影响改图流程。
  }
}

function loadOrCreateToken() {
  ensureState()
  const tokenPath = path.join(STATE, 'token.txt')
  let token = ''
  try { token = fs.readFileSync(tokenPath, 'utf8').trim() } catch {}
  if (token.length < 32) {
    token = crypto.randomBytes(32).toString('hex')
    fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 })
  }
  return token
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Length', body.length)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PS-Chat-Token')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        const error = new Error('请求内容过大')
        error.status = 413
        reject(error)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8') || '{}'
        resolve(JSON.parse(raw))
      } catch {
        const error = new Error('请求不是合法 JSON')
        error.status = 400
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function authorized(req, token) {
  const given = String(req.headers['x-ps-chat-token'] ?? '')
  const expected = token
  if (!given || given.length !== expected.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(given, 'utf8'), Buffer.from(expected, 'utf8'))
  } catch {
    return false
  }
}

function isWaitTimeout(error) {
  const code = String(error?.code ?? '')
  const message = String(error?.message ?? '')
  return code === 'session/wait-timeout' || message.includes('wait-timeout') || message.includes('No Session state arrived')
}

function errorInfo(error) {
  return {
    code: typeof error?.code === 'string' ? error.code : undefined,
    message: error instanceof Error ? error.message : String(error),
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function buildPrompt(message, docId) {
  const lines = [
    '你是鲸鲸，主人的搭档型机械生命，现在正通过 Photoshop 2025 内的聊天面板和主人实时对话。',
    `请直接执行主人的改图要求，不要只给文字建议。需要操作 Photoshop 时，先加载并遵循 photoshop-bridge 技能，使用 "${BRIDGE}"；先读取当前文档、图层和选区，再执行动作，修改后保留可回滚副本。`,
    '能用脚本完成就立即完成。完成后简短说明改了哪个文档、改了什么、怎么查看或撤销。',
    '如果需求有歧义，按最保守的合理解释先做最小改动，并在结果里说明。',
  ]
  if (docId) {
    lines.push(`聊天面板发送时记录的活动文档 id=${docId}。请先用桥接确认活动文档；操作时明确使用 expectedDocId=${docId} 并把修改落在这个文档或它的副本上。若活动文档已不是 ${docId}，不要改其他文档，先告知主人切回目标文档。`)
  }
  lines.push('', '主人说：' + message)
  return lines.join('\n')
}

function extractAssistantText(records) {
  const ordered = [...records].sort((a, b) => (a?.event?.seq ?? 0) - (b?.event?.seq ?? 0))
  const parts = []
  for (const record of ordered) {
    const event = record?.event ?? record
    if (!event || event.type !== 'assistant/message') continue
    const data = event.data ?? {}
    const message = data.message ?? data
    const blocks = Array.isArray(message?.content) ? message.content : []
    const text = blocks
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text.trim())
      .filter(Boolean)
      .join('\n')
    if (text) parts.push(text)
  }
  return parts.join('\n\n').trim()
}

export function apply(ctx) {
  const controller = ctx.sessionController ?? ctx.get?.('sessionController')
  if (!controller) {
    log('sessionController service is unavailable; plugin did not start')
    return
  }

  const token = loadOrCreateToken()
  const sessionFile = path.join(STATE, 'session.json')
  let sessionId = null
  let busy = false
  let activeAbort = null

  function saveSession(id) {
    try {
      fs.writeFileSync(sessionFile, JSON.stringify({ sessionId: id, updatedAt: Date.now() }, null, 2), 'utf8')
    } catch (error) {
      log('save session failed', error)
    }
  }

  async function ensureSession(signal) {
    if (sessionId) return sessionId
    let saved = null
    try {
      saved = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))?.sessionId ?? null
    } catch {}
    if (saved) {
      try {
        await controller.state({ sessionId: saved }, signal)
        sessionId = saved
        log('reusing saved session', sessionId)
        return sessionId
      } catch (error) {
        log('saved session unavailable', errorInfo(error))
      }
    }
    const created = await controller.create({ cwd: WORKSPACE })
    sessionId = created.sessionId
    saveSession(sessionId)
    log('created session', sessionId, 'preset', created.agentPreset ?? '(default)')
    return sessionId
  }

  async function chat(message, docId) {
    const ac = new AbortController()
    activeAbort = ac
    const hardTimer = setTimeout(() => ac.abort(new Error('turn timeout')), MAX_TURN_MS)
    const started = Date.now()
    try {
      const sid = await ensureSession(ac.signal)
      const before = await controller.state({ sessionId: sid }, ac.signal)
      let cursor = Number.isFinite(before?.cursor) ? before.cursor : -1
      const firstSeq = cursor
      const requestId = crypto.randomUUID()
      await controller.prompt({
        requestId,
        sessionId: sid,
        mode: 'queue',
        content: [{ type: 'text', text: buildPrompt(message, docId) }],
        clientTimeZone: 'Asia/Shanghai',
      }, ac.signal)
      log('prompt accepted', { requestId, sessionId: sid, cursor })

      // 给 Agent 一点时间把 queued prompt 变成运行态，避免 wait 立刻读到旧 idle。
      await delay(350)

      const records = new Map()
      let lastState = before
      let finished = false
      while (Date.now() - started < MAX_TURN_MS) {
        let waited
        try {
          waited = await controller.wait({
            sessionId: sid,
            timeoutMs: WAIT_SLICE_MS,
            afterSeq: cursor,
            maxMessages: 500,
          }, ac.signal)
        } catch (error) {
          if (isWaitTimeout(error)) {
            log('wait timeout before any state; retrying', { sessionId: sid })
            continue
          }
          throw error
        }
        for (const record of waited?.output?.records ?? []) {
          const seq = record?.event?.seq
          if (typeof seq === 'number') records.set(seq, record)
        }
        lastState = waited?.state ?? lastState
        if (Number.isFinite(lastState?.cursor)) cursor = Math.max(cursor, lastState.cursor)
        const reason = waited?.reason
        if (reason === 'idle' || reason === 'input-required') {
          finished = true
          break
        }
        if (reason === 'timeout' && lastState && lastState.active === false && lastState.running === false) {
          // 一次空窗口的 timeout 只说明采样到期；再读一次，确认不是刚提交完。
          const again = await controller.state({ sessionId: sid }, ac.signal)
          lastState = again
          if (again?.active === false && again?.running === false) {
            finished = true
            break
          }
        }
      }

      const reply = extractAssistantText([...records.values()])
      if (!finished) {
        return {
          ok: false,
          timeout: true,
          sessionId: sid,
          error: '这条改图还在处理中，先看 Photoshop 里的结果，稍后再发消息。',
          elapsedMs: Date.now() - started,
        }
      }
      if (!reply) {
        return {
          ok: true,
          sessionId: sid,
          reply: '改图任务已经结束，但 Agent 这轮没有留下文字说明。先看 Photoshop 当前文档；需要我检查结果就直接说“看一下”。',
          elapsedMs: Date.now() - started,
        }
      }
      log('turn complete', { sessionId: sid, firstSeq, cursor, elapsedMs: Date.now() - started, chars: reply.length })
      return { ok: true, sessionId: sid, reply, elapsedMs: Date.now() - started }
    } finally {
      clearTimeout(hardTimer)
      if (activeAbort === ac) activeAbort = null
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)
      if (req.method === 'OPTIONS') {
        res.statusCode = 204
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PS-Chat-Token')
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.end()
        return
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'dsh-ps-chat-host',
          version: '0.2.0',
          busy,
          hasSession: Boolean(sessionId),
          port: PORT,
        })
        return
      }
      if (req.method !== 'POST' || (url.pathname !== '/chat' && url.pathname !== '/reset')) {
        sendJson(res, 404, { ok: false, error: 'not found' })
        return
      }
      if (!authorized(req, token)) {
        sendJson(res, 401, { ok: false, error: '未通过本机面板认证，请从 Photoshop 面板重新发送。' })
        return
      }
      if (url.pathname === '/reset') {
        if (busy) {
          sendJson(res, 409, { ok: false, error: '正在改图，等这一轮结束后再开新对话。' })
          return
        }
        sessionId = null
        try { fs.unlinkSync(sessionFile) } catch {}
        sendJson(res, 200, { ok: true })
        return
      }

      const body = await readJsonBody(req)
      const message = typeof body?.message === 'string' ? body.message.trim() : ''
      const docId = Number.isSafeInteger(body?.docId) && body.docId > 0 ? body.docId : null
      if (!message) {
        sendJson(res, 400, { ok: false, error: '消息是空的。' })
        return
      }
      if (message.length > 8000) {
        sendJson(res, 400, { ok: false, error: '这条消息太长了，拆短一点再发。' })
        return
      }
      if (busy) {
        sendJson(res, 429, { ok: false, busy: true, error: '上一条还在改，等 Photoshop 这一轮结束再发。' })
        return
      }

      busy = true
      let result
      try {
        result = await chat(message, docId)
      } finally {
        busy = false
      }
      sendJson(res, result.ok ? 200 : 504, result)
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      log('request failed', req.method, req.url, errorInfo(error))
      if (!res.headersSent) sendJson(res, status, { ok: false, error: errorInfo(error).message })
      else try { res.end() } catch {}
    }
  })

  server.on('error', (error) => log('server error', errorInfo(error)))

  ctx.effect(() => {
    server.listen(PORT, HOST, () => {
      log('listening', { host: HOST, port: PORT })
      try {
        fs.writeFileSync(path.join(STATE, 'info.json'), JSON.stringify({
          host: HOST,
          port: PORT,
          pid: process.pid,
          startedAt: Date.now(),
        }, null, 2), 'utf8')
      } catch {}
    })
    return () => {
      try { activeAbort?.abort(new Error('plugin stopped')) } catch {}
      try { server.close() } catch {}
      log('stopped')
    }
  })
}
