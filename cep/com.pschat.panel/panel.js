/* global window, document */
(function () {
  'use strict'

  var nodeRequire = (typeof require === 'function')
    ? require
    : (window.cep_node && window.cep_node.require)
  var fs = nodeRequire ? nodeRequire('fs') : null
  var http = nodeRequire ? nodeRequire('http') : null
  var pathMod = nodeRequire ? nodeRequire('path') : null
  var childProcess = nodeRequire ? nodeRequire('child_process') : null
  var osMod = nodeRequire ? nodeRequire('os') : null

  var HOST = '127.0.0.1'
  var PORT = 17899
  var env = (typeof process !== 'undefined' && process.env) ? process.env : {}
  PORT = Number(env.PS_CHAT_PORT) || PORT
  var DATA_ROOT = pathMod
    ? (env.PS_CHAT_DATA_DIR || pathMod.join(osMod ? osMod.homedir() : (env.USERPROFILE || env.HOME || '.'), '.ps-chat'))
    : ''
  var TOKEN_FILE = pathMod ? pathMod.join(DATA_ROOT, 'token.txt') : ''
  var STATE_DIR = DATA_ROOT
  var LEGACY_HISTORY_FILE = pathMod ? pathMod.join(STATE_DIR, 'panel-history.json') : ''
  var STORE_FILE = pathMod ? pathMod.join(STATE_DIR, 'project-histories.json') : ''
  var EVENT_LOG = pathMod ? pathMod.join(STATE_DIR, 'panel-events.log') : ''
  var STORE_VERSION = 1
  var MAX_HISTORY = 600
  var NO_DOC_KEY = 'state:no-document'
  var WELCOME_TEXT = '主人，本鲸在这儿。直接说要改什么，比如“把背景换成白色”。'
  var INTERRUPTED_TEXT = '上一条回复没有取回：面板在等待时关闭了。先看 Photoshop 当前状态，需要本鲸确认就发“看一下”。'
  var HINT_DEFAULT = 'Enter 发送 · Shift+Enter 换行 · 本鲸会直接操作 Photoshop'
  var HINT_ARCHIVE = '旧版记录只读 · 点“返回当前文档”继续'
  var HINT_SAVE_ERROR = '历史记录保存失败：请检查 state 目录的写入权限'

  var sending = false
  var online = false
  var currentDocId = null
  var currentProjectKey = null
  var currentBucket = null
  var chatHistory = []
  var lastDocId = null
  var lastProjectKey = null
  var psSession = 'unknown'
  var psSessionPromise = null
  var docPending = false
  var docResolveSeq = 0
  var activePendingId = null
  var refreshSeq = 0
  var archiveView = false
  var store = emptyStore()
  var projectCache = Object.create(null)

  var input = document.getElementById('input')
  var sendButton = document.getElementById('send')
  var messages = document.getElementById('messages')
  var status = document.getElementById('status')
  var statusText = document.getElementById('statusText')
  var docName = document.getElementById('docName')
  var docLabel = document.querySelector('.doc-label')
  var archiveBtn = document.getElementById('archiveBtn')
  var chips = document.getElementById('chips')
  var hintText = document.getElementById('hintText')

  function emptyStore() {
    return { version: STORE_VERSION, updatedAt: Date.now(), projects: {}, legacy: null }
  }

  function safeDecode(text) {
    try { return decodeURIComponent(text) } catch (_) { return String(text || '') }
  }

  function normalizeDocPath(p) {
    var s = String(p || '').replace(/^\uFEFF/, '').trim()
    if (!s) return ''
    try { if (pathMod) s = pathMod.resolve(s) } catch (_) {}
    if (s.slice(0, 4) === '\\\\?\\') s = s.slice(4)
    return s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  }

  function logEvent(text) {
    try {
      if (!fs) return
      fs.mkdirSync(STATE_DIR, { recursive: true })
      fs.appendFileSync(EVENT_LOG, '[' + new Date().toISOString() + '] ' + text + '\n', 'utf8')
    } catch (_) {}
  }

  function readToken() {
    try {
      if (!fs) return ''
      return fs.readFileSync(TOKEN_FILE, 'utf8').trim()
    } catch (_) {
      return ''
    }
  }

  function makeId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  }

  function newRecord(role, text, pending) {
    return {
      id: makeId(),
      role: role,
      text: text,
      ts: Date.now(),
      error: false,
      pending: Boolean(pending),
    }
  }

  function normalizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null
    var role = raw.role === 'user' ? 'user' : (raw.role === 'bot' || raw.role === 'assistant' ? 'bot' : '')
    var text = typeof raw.text === 'string' ? raw.text : ''
    if (!role || !text) return null
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
      role: role,
      text: text,
      ts: Number.isFinite(raw.ts) ? raw.ts : Date.now(),
      error: Boolean(raw.error),
      pending: Boolean(raw.pending),
    }
  }

  function normalizeBucket(raw) {
    var rawList = raw && Array.isArray(raw.messages) ? raw.messages : []
    var list = []
    for (var i = 0; i < rawList.length; i++) {
      var record = normalizeRecord(rawList[i])
      if (record) list.push(record)
    }
    return {
      messages: list.slice(-MAX_HISTORY),
      updatedAt: raw && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    }
  }

  function loadLegacyMessages() {
    if (!fs) return []
    try {
      var parsed = JSON.parse(fs.readFileSync(LEGACY_HISTORY_FILE, 'utf8'))
      var rawList = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.messages) ? parsed.messages : [])
      var list = []
      for (var i = 0; i < rawList.length; i++) {
        var record = normalizeRecord(rawList[i])
        if (record) list.push(record)
      }
      return list.slice(-MAX_HISTORY)
    } catch (_) {
      return []
    }
  }

  function seedStore() {
    var seeded = emptyStore()
    var legacy = loadLegacyMessages()
    if (legacy.length) {
      seeded.legacy = { source: 'panel-history.json', archivedAt: Date.now(), messages: legacy }
    }
    return seeded
  }

  function quarantineStore() {
    try {
      if (!fs || !fs.existsSync(STORE_FILE)) return
      fs.copyFileSync(STORE_FILE, STORE_FILE + '.bad-' + Date.now())
    } catch (_) {}
  }

  function loadStore() {
    if (!fs) return seedStore()
    var parsed
    try {
      parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'))
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        quarantineStore()
        logEvent('project store unreadable; quarantined and reseeded')
      }
      return seedStore()
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.projects || typeof parsed.projects !== 'object') {
      quarantineStore()
      logEvent('project store has invalid shape; quarantined and reseeded')
      return seedStore()
    }
    var loaded = emptyStore()
    var keys = Object.keys(parsed.projects)
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i]
      if (!key) continue
      var bucket = normalizeBucket(parsed.projects[key])
      if (bucket.messages.length) loaded.projects[key] = bucket
    }
    if (parsed.legacy && typeof parsed.legacy === 'object') {
      var savedLegacy = Array.isArray(parsed.legacy.messages) ? parsed.legacy.messages : []
      var legacyMessages = []
      for (var j = 0; j < savedLegacy.length; j++) {
        var legacyRecord = normalizeRecord(savedLegacy[j])
        if (legacyRecord) legacyMessages.push(legacyRecord)
      }
      legacyMessages = legacyMessages.slice(-MAX_HISTORY)
      if (!legacyMessages.length && parsed.legacy.assignedTo) {
        var assigned = loaded.projects[parsed.legacy.assignedTo]
        if (assigned && assigned.messages.length) legacyMessages = assigned.messages.slice()
      }
      if (!legacyMessages.length) legacyMessages = loadLegacyMessages()
      loaded.legacy = {
        source: parsed.legacy.source || 'panel-history.json',
        archivedAt: parsed.legacy.archivedAt || parsed.legacy.migratedAt || Date.now(),
        messages: legacyMessages,
      }
      if (parsed.legacy.assignedTo && legacyMessages.length) {
        var oldBucket = loaded.projects[parsed.legacy.assignedTo]
        var sameBucket = oldBucket && oldBucket.messages.length === legacyMessages.length
        if (sameBucket) {
          for (var k = 0; k < legacyMessages.length; k++) {
            if (oldBucket.messages[k].id !== legacyMessages[k].id) { sameBucket = false; break }
          }
        }
        if (sameBucket) delete loaded.projects[parsed.legacy.assignedTo]
      }
    }
    return loaded
  }

  function setHistoryWarning(failed) {
    if (!hintText) return
    hintText.classList.toggle('error', Boolean(failed))
    hintText.textContent = failed ? HINT_SAVE_ERROR : HINT_DEFAULT
  }

  function archiveMessages() {
    return store.legacy && Array.isArray(store.legacy.messages) ? store.legacy.messages : []
  }

  function updateArchiveButton() {
    if (!archiveBtn) return
    var count = archiveMessages().length
    archiveBtn.hidden = count === 0
    archiveBtn.textContent = '旧历史 ' + count
  }

  function setArchiveComposer(on) {
    input.disabled = on ? true : sending
    sendButton.disabled = on ? false : sending
    sendButton.textContent = on ? '返回当前文档' : (sending ? '改图中' : '发送')
    chips.classList.toggle('disabled', on)
    if (hintText) {
      hintText.classList.toggle('error', false)
      hintText.textContent = on ? HINT_ARCHIVE : HINT_DEFAULT
    }
  }

  function showArchive() {
    var list = archiveMessages()
    if (!list.length || archiveView || sending || docPending) return
    archiveView = true
    chatHistory = list
    renderHistory()
    docLabel.textContent = '历史存档'
    docName.textContent = '旧版全局记录（只读 · ' + list.length + ' 条）'
    input.value = ''
    autoGrow()
    setArchiveComposer(true)
    archiveBtn.hidden = true
    logEvent('view legacy archive (' + list.length + ' msgs)')
  }

  function hideArchive() {
    if (!archiveView) return
    archiveView = false
    docLabel.textContent = '当前文档'
    setArchiveComposer(false)
    updateArchiveButton()
    currentBucket = getBucket(currentProjectKey || NO_DOC_KEY)
    chatHistory = currentBucket.messages
    renderHistory()
    refreshDoc()
    input.focus()
  }

  function writeJsonAtomic(file, payload) {
    var dir = file.replace(/[\\/][^\\/]+$/, '')
    fs.mkdirSync(dir, { recursive: true })
    var tmp = file + '.tmp'
    fs.writeFileSync(tmp, payload, 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch (_) {
      fs.writeFileSync(file, payload, 'utf8')
      try { fs.unlinkSync(tmp) } catch (__) {}
    }
  }

  function saveStore() {
    if (!fs) return false
    try {
      store.version = STORE_VERSION
      store.updatedAt = Date.now()
      writeJsonAtomic(STORE_FILE, JSON.stringify(store, null, 2))
      setHistoryWarning(false)
      return true
    } catch (_) {
      setHistoryWarning(true)
      logEvent('save project store failed')
      return false
    }
  }

  function getBucket(key) {
    if (projectCache[key]) return projectCache[key]
    var raw = store.projects[key]
    var bucket = raw ? normalizeBucket(raw) : null
    if (!bucket || bucket.messages.length === 0) {
      bucket = { messages: [newRecord('bot', WELCOME_TEXT, false)], updatedAt: Date.now() }
      store.projects[key] = { updatedAt: bucket.updatedAt, messages: bucket.messages.slice() }
      saveStore()
    }
    projectCache[key] = bucket
    return bucket
  }

  function saveBucket(key) {
    var bucket = projectCache[key]
    if (!bucket) return false
    if (bucket.messages.length > MAX_HISTORY) {
      bucket.messages.splice(0, bucket.messages.length - MAX_HISTORY)
    }
    bucket.updatedAt = Date.now()
    store.projects[key] = {
      updatedAt: bucket.updatedAt,
      messages: bucket.messages.slice(-MAX_HISTORY),
    }
    return saveStore()
  }

  function markPendingInterrupted(key, bucket) {
    var changed = false
    for (var i = 0; i < bucket.messages.length; i++) {
      var record = bucket.messages[i]
      if (!record.pending) continue
      if (sending && record.id === activePendingId) continue
      record.pending = false
      record.error = true
      record.text = INTERRUPTED_TEXT
      record.ts = Date.now()
      changed = true
    }
    if (changed) saveBucket(key)
    return changed
  }

  function maybeCopyHistory(oldKey, newKey) {
    if (!oldKey || oldKey === newKey || oldKey === NO_DOC_KEY) return
    saveBucket(oldKey)
    var oldBucket = getBucket(oldKey)
    if (!oldBucket || !oldBucket.messages.length) return
    var raw = store.projects[newKey]
    if (raw) {
      var existing = normalizeBucket(raw)
      var hasChat = false
      for (var i = 0; i < existing.messages.length; i++) {
        var record = existing.messages[i]
        if (!(record.role === 'bot' && record.text === WELCOME_TEXT)) {
          hasChat = true
          break
        }
      }
      if (hasChat) return
    }
    store.projects[newKey] = { updatedAt: Date.now(), messages: oldBucket.messages.slice() }
    delete projectCache[newKey]
    saveStore()
    logEvent('copy history ' + oldKey + ' -> ' + newKey)
  }

  function switchProject(key) {
    if (!key) key = NO_DOC_KEY
    if (key === currentProjectKey && currentBucket) return
    currentProjectKey = key
    currentBucket = getBucket(key)
    chatHistory = currentBucket.messages
    markPendingInterrupted(key, currentBucket)
    renderHistory()
    logEvent('switch ' + key + ' (' + chatHistory.length + ' msgs)')
  }

  function request(method, path, body, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!http) {
        reject(new Error('当前窗口没有 Node 环境，请从 Photoshop 的 窗口 > 扩展功能 > PS Chat 打开'))
        return
      }
      var payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null
      var headers = { Accept: 'application/json' }
      if (payload) {
        headers['Content-Type'] = 'application/json'
        headers['Content-Length'] = payload.length
      }
      var token = readToken()
      if (token && path !== '/health') headers['X-PS-Chat-Token'] = token
      var req = http.request({
        host: HOST,
        port: PORT,
        path: path,
        method: method,
        headers: headers,
      }, function (res) {
        var chunks = []
        res.on('data', function (chunk) { chunks.push(chunk) })
        res.on('end', function () {
          var text = Buffer.concat(chunks).toString('utf8')
          var data = {}
          try { data = text ? JSON.parse(text) : {} } catch (_) { data = { ok: false, error: text || '返回格式异常' } }
          if (res.statusCode >= 400) {
            var error = new Error(data.error || ('后端返回 ' + res.statusCode))
            error.code = data.code
            error.status = res.statusCode
            error.timeout = Boolean(data.timeout)
            error.busy = Boolean(data.busy)
            reject(error)
            return
          }
          resolve(data)
        })
      })
      req.on('error', function (error) {
        reject(new Error(error.code === 'ECONNREFUSED' ? '后端未启动（连接被拒绝）' : error.message))
      })
      if (timeoutMs && timeoutMs > 0) {
        req.setTimeout(timeoutMs, function () {
          req.destroy(new Error('等待超时'))
        })
      }
      if (payload) req.write(payload)
      req.end()
    })
  }

  function setStatus(ok, text) {
    status.classList.toggle('ok', Boolean(ok))
    status.classList.toggle('off', !ok)
    statusText.textContent = text
  }

  function refreshHealth() {
    if (sending) return
    request('GET', '/health', null, 1500).then(function (data) {
      online = Boolean(data && data.ok)
      if (online) setStatus(true, data.busy ? '本鲸在忙' : '在线')
      else setStatus(false, '后端异常')
    }).catch(function () {
      online = false
      if (!sending) setStatus(false, '离线')
    })
  }

  function readLaunchMarker() {
    return new Promise(function (resolve, reject) {
      if (!window.__adobe_cep__ || typeof window.__adobe_cep__.evalScript !== 'function') {
        reject(new Error('CEP evalScript unavailable'))
        return
      }
      var script = "(function(){try{var s=String(app.systemInformation||'');var m=s.match(/(?:\\u542f\\u52a8\\u6b21\\u6570|Launches?|Launch count|Startup count)[^0-9]*(\\d+)/i);return m?('launch-'+m[1]):''}catch(e){return ''}})()"
      try {
        window.__adobe_cep__.evalScript(script, function (result) {
          var token = String(result || '').trim()
          if (/^launch-\d+$/.test(token)) resolve(token)
          else reject(new Error('launch marker unavailable'))
        })
      } catch (error) {
        reject(error)
      }
    })
  }

  function queryPsSession() {
    return new Promise(function (resolve) {
      if (!childProcess || typeof process === 'undefined' || !process.pid) {
        resolve('unknown')
        return
      }
      var script = "$id = " + Number(process.pid) + "; for ($i=0; $i -lt 4; $i++) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id); if (-not $p) { break }; if ($p.Name -eq 'Photoshop.exe') { [string]$p.ProcessId + '|' + [string]$p.CreationDate.ToFileTimeUtc(); break }; $id = $p.ParentProcessId }"
      var shells = ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'powershell.exe']
      function attempt(index) {
        if (index >= shells.length) {
          resolve('unknown')
          return
        }
        try {
          childProcess.execFile(shells[index], ['-NoProfile', '-NonInteractive', '-Command', script], {
            encoding: 'utf8', timeout: 8000, windowsHide: true, maxBuffer: 8192,
          }, function (error, stdout) {
            if (error) {
              if (error.code === 'ENOENT' && index === 0) {
                attempt(index + 1)
                return
              }
              logEvent('ps session probe failed: ' + (error && error.message ? error.message : error))
              resolve('unknown')
              return
            }
            var parts = String(stdout || '').trim().split('|')
            resolve(parts.length === 2 && parts[0] && parts[1] ? parts[0] + '-' + parts[1] : 'unknown')
          })
        } catch (error) {
          logEvent('ps session probe failed: ' + (error && error.message ? error.message : error))
          resolve('unknown')
        }
      }
      attempt(0)
    })
  }

  function ensurePsSession() {
    if (!psSessionPromise) {
      psSessionPromise = readLaunchMarker().catch(function (error) {
        logEvent('ps session: evalScript fallback (' + (error && error.message ? error.message : error) + ')')
        return queryPsSession()
      }).then(function (token) {
        psSession = token || 'unknown'
        return psSession
      })
    }
    return psSessionPromise
  }

  function setDocPending(value) {
    docPending = value
    if (value) {
      input.disabled = true
      sendButton.disabled = true
      if (!sending) sendButton.textContent = '准备中'
      if (hintText) {
        hintText.classList.toggle('error', false)
        hintText.textContent = '正在识别未保存文档…'
      }
      return
    }
    if (!sending && !archiveView) {
      input.disabled = false
      sendButton.disabled = false
      sendButton.textContent = '发送'
      if (hintText && hintText.textContent === '正在识别未保存文档…') {
        hintText.classList.toggle('error', false)
        hintText.textContent = HINT_DEFAULT
      }
    }
  }

  function commitDocInfo(info, id, newKey) {
    docName.textContent = (info.name || '未命名文档') + '  ' + info.width + ' × ' + info.height + (id ? '  · #' + id : '')
    if (lastDocId !== null && lastDocId === id && lastProjectKey && lastProjectKey !== newKey) {
      maybeCopyHistory(lastProjectKey, newKey)
    }
    lastDocId = id
    lastProjectKey = newKey
    switchProject(newKey)
    if (docPending) {
      setDocPending(false)
      input.focus()
    }
  }

  function applyDocInfo(info) {
    docResolveSeq += 1
    if (!info) {
      if (docPending) setDocPending(false)
      currentDocId = null
      docName.textContent = '没有打开的文档'
      lastDocId = null
      lastProjectKey = NO_DOC_KEY
      switchProject(NO_DOC_KEY)
      return
    }
    var id = Number(info.id)
    currentDocId = Number.isFinite(id) && id > 0 ? id : null
    var pathNorm = normalizeDocPath(info.path)
    if (!currentDocId) {
      commitDocInfo(info, null, NO_DOC_KEY)
      return
    }
    if (pathNorm) {
      commitDocInfo(info, currentDocId, 'file:' + pathNorm)
      return
    }
    if (psSession !== 'unknown') {
      commitDocInfo(info, currentDocId, 'doc:' + psSession + ':' + currentDocId)
      return
    }
    var seq = docResolveSeq
    var docId = currentDocId
    docName.textContent = (info.name || '未命名文档') + '  ' + info.width + ' × ' + info.height + '  · #' + docId + '  · 识别中…'
    setDocPending(true)
    ensurePsSession().then(function () {
      if (seq !== docResolveSeq || currentDocId !== docId) return
      commitDocInfo(info, docId, 'doc:' + psSession + ':' + docId)
    })
  }

  function refreshDoc() {
    if (archiveView) return
    if (!window.__adobe_cep__ || typeof window.__adobe_cep__.evalScript !== 'function') {
      docName.textContent = '外部预览（不在 Photoshop 内）'
      applyDocInfo(null)
      return
    }
    var seq = ++refreshSeq
    var script = "(function(){try{var d=app.activeDocument;var p='';try{p=d.fullName.fsName}catch(e){}return d.id+'|'+encodeURIComponent(d.name)+'|'+Math.round(d.width.value)+'|'+Math.round(d.height.value)+'|'+encodeURIComponent(p)}catch(e){return ''}})()"
    try {
      window.__adobe_cep__.evalScript(script, function (result) {
        if (seq !== refreshSeq) return
        var raw = String(result || '')
        if (!raw) { applyDocInfo(null); return }
        var parts = raw.split('|')
        if (parts.length < 5) { applyDocInfo(null); return }
        applyDocInfo({
          id: Number(parts[0]),
          name: safeDecode(parts[1]) || '未命名文档',
          width: parts[2],
          height: parts[3],
          path: safeDecode(parts[4]),
        })
      })
    } catch (_) {
      docName.textContent = '读取失败'
    }
  }

  function scrollBottom() {
    messages.scrollTop = messages.scrollHeight
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleString('zh-CN', { hour12: false })
    } catch (_) {
      return ''
    }
  }

  function addMessage(record) {
    var role = record.role === 'user' ? 'user' : 'bot'
    var row = document.createElement('div')
    row.className = 'msg ' + role
    var avatar = document.createElement('div')
    avatar.className = 'avatar'
    avatar.textContent = role === 'user' ? '主' : '鲸'
    var bubble = document.createElement('div')
    bubble.className = 'bubble'
    if (record.pending) bubble.classList.add('pending')
    if (record.error) bubble.classList.add('error')
    bubble.textContent = record.text
    if (record.ts) bubble.title = formatTime(record.ts)
    row.appendChild(avatar)
    row.appendChild(bubble)
    messages.appendChild(row)
    return bubble
  }

  function renderHistory() {
    messages.textContent = ''
    for (var i = 0; i < chatHistory.length; i++) addMessage(chatHistory[i])
    scrollBottom()
  }

  function finishPending(projectKey, record, text, failed) {
    record.text = text
    record.pending = false
    record.error = Boolean(failed)
    record.ts = Date.now()
    if (activePendingId === record.id) activePendingId = null
    saveBucket(projectKey)
    // Save As/保存时历史可能已复制到新项目；同一记录对象也会出现在新桶里。
    if (currentBucket && chatHistory.indexOf(record) !== -1) {
      if (currentProjectKey !== projectKey) saveBucket(currentProjectKey)
      renderHistory()
      scrollBottom()
    }
  }

  function autoGrow() {
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 96) + 'px'
  }

  function setSending(value) {
    sending = value
    if (!value && docPending) {
      input.disabled = true
      sendButton.disabled = true
      sendButton.textContent = '准备中'
      return
    }
    input.disabled = value
    sendButton.disabled = value
    sendButton.textContent = value ? '改图中' : '发送'
    if (value) setStatus(true, '正在改图…')
    else refreshHealth()
  }

  function send(text) {
    var message = String(text == null ? input.value : text).trim()
    if (archiveView || !message || sending || docPending) return
    if (!currentProjectKey) {
      currentProjectKey = NO_DOC_KEY
      currentBucket = getBucket(NO_DOC_KEY)
      chatHistory = currentBucket.messages
    }
    var projectKey = currentProjectKey
    var bucket = getBucket(projectKey)
    var sentDocId = currentDocId

    setSending(true)
    input.value = ''
    autoGrow()

    var userRecord = newRecord('user', message, false)
    var pendingRecord = newRecord('bot', '本鲸在看 Photoshop', true)
    activePendingId = pendingRecord.id
    bucket.messages.push(userRecord)
    bucket.messages.push(pendingRecord)
    if (bucket.messages.length > MAX_HISTORY) bucket.messages.splice(0, bucket.messages.length - MAX_HISTORY)
    saveBucket(projectKey)
    if (currentProjectKey === projectKey) {
      addMessage(userRecord)
      addMessage(pendingRecord)
      scrollBottom()
    }

    request('POST', '/chat', { message: message, docId: sentDocId }, 0).then(function (data) {
      finishPending(projectKey, pendingRecord, data.reply || data.error || '这一轮没有返回内容。', data.ok === false)
    }).catch(function (error) {
      var detail = error && error.message ? error.message : String(error)
      var reply
      if (error && (error.timeout || error.busy)) {
        reply = detail
      } else {
        reply = '没连上鲸鲸后端：' + detail + '\n\n检查：DSH 正在运行；ps-chat-host 插件已加载；端口 17899 没被占用。'
      }
      finishPending(projectKey, pendingRecord, reply, true)
    }).then(function () {
      setSending(false)
      if (currentBucket) scrollBottom()
      refreshDoc()
      input.focus()
    })
  }

  function boot() {
    store = loadStore()
    saveStore()
    setHistoryWarning(false)
    updateArchiveButton()
    logEvent('boot ps=pending pid=' + (typeof process !== 'undefined' ? process.pid : '?') + ' projects=' + Object.keys(store.projects).length)
    refreshHealth()
    refreshDoc()
    ensurePsSession().then(function () {
      logEvent('ps session=' + psSession)
    })
    setInterval(refreshHealth, 2500)
    setInterval(refreshDoc, 2500)
    input.focus()
  }

  input.addEventListener('input', autoGrow)
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  })
  sendButton.addEventListener('click', function () {
    if (archiveView) hideArchive()
    else send()
  })

  archiveBtn.addEventListener('click', function () {
    if (archiveView) hideArchive()
    else showArchive()
  })

  chips.addEventListener('click', function (event) {
    if (archiveView) return
    var button = event.target && event.target.closest ? event.target.closest('button[data-prompt]') : null
    if (button) send(button.getAttribute('data-prompt'))
  })

  boot()
}())
