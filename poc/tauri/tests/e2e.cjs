// PoC のプロンプト抽出・FTS 検索・ファイル監視の自動同期を、ビルド済み exe と IPC で確かめる E2E テスト。
// 実行: node poc/tauri/tests/e2e.cjs
// 前提: poc/tauri/src-tauri/target/release/taggedviewer.exe がビルド済み、リポジトリの node_modules に playwright がある。
// 検証用の CDP ポート (9223) はリリースの exe に含めず、ここから WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS で付ける。
// 使い捨てのライブラリを OS の一時フォルダに作り、モデルは置かない (索引と監視だけを確認する)。

const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')
const { spawn } = require('child_process')

const ROOT = path.resolve(__dirname, '../../..')
const EXE = path.join(ROOT, 'poc/tauri/src-tauri/target/release/taggedviewer.exe')
const E2E_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'taggedviewer-poc-e2e-userdata-'))
const CDP_URL = 'http://127.0.0.1:9223'
// E2E_REAL_MODEL=1 のときだけ、実際の WD14 モデル (test_models) でタグ付けまで通す
const REAL_MODEL = process.env.E2E_REAL_MODEL === '1'

let chromium
try {
  chromium = require('playwright').chromium
} catch {
  chromium = require(path.join(ROOT, 'node_modules/playwright')).chromium
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const basename = (p) => path.basename(p)

// --- テスト用 PNG (tEXt / iTXt 付き) を作る ---------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const kind = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0)
  return Buffer.concat([len, kind, data, crc])
}

function makePng(extraChunks, w = 32, h = 32) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const raw = Buffer.alloc((1 + w * 3) * h)
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3)
    raw[row] = 0
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = (x * 7 + y * 3) & 0xff
      raw[row + 2 + x * 3] = (x * 3 + y * 5) & 0xff
      raw[row + 3 + x * 3] = (x + y * 2) & 0xff
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extraChunks,
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function textChunk(key, value) {
  return chunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(value, 'utf8')]))
}

function itxtChunk(key, value) {
  const head = Buffer.concat([Buffer.from(key, 'utf8'), Buffer.from([0, 0, 0, 0, 0])])
  return chunk('iTXt', Buffer.concat([head, Buffer.from(value, 'utf8')]))
}

// 1x1 の JPEG (プロンプトは入っていない)
const TINY_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64'
)

const FIXTURES = {
  'p01-a1111.png': makePng([
    textChunk(
      'parameters',
      'masterpiece, 1girl, cherry blossoms\nNegative prompt: lowres\nSteps: 20, Seed: 111, Model: AnythingV5'
    ),
  ]),
  'p02-a1111-itxt.png': makePng([
    itxtChunk(
      'parameters',
      '1girl, red dress, silver hair, garden\nNegative prompt: bad hands\nSteps: 25, Seed: 222, Model: AnythingV5'
    ),
  ]),
  'p03-comfyui.png': makePng([
    textChunk(
      'prompt',
      JSON.stringify({
        '3': { inputs: { text: 'night city, neon, rainy', ckpt_name: 'dreamshaper', seed: 333 } },
        '4': { inputs: { text: 'blurry, lowres' } },
      })
    ),
  ]),
  'p04-novelai.png': makePng([
    textChunk(
      'Comment',
      JSON.stringify({ prompt: '1girl, silver hair, moon', uc: 'bad anatomy', seed: 444, model: 'NovelAI' })
    ),
  ]),
  'p05-plain.png': makePng([], 64, 32),
  'p06-other.jpg': TINY_JPG,
}

const EXPECTED_SEARCH = {
  cherry: ['p01-a1111.png'],
  '1girl': ['p01-a1111.png', 'p02-a1111-itxt.png', 'p04-novelai.png'],
  'silver hair': ['p02-a1111-itxt.png', 'p04-novelai.png'],
  'silver, garden': ['p02-a1111-itxt.png'],
  'silver gold': [],
  'bad anatomy': ['p04-novelai.png'],
  AnythingV5: ['p01-a1111.png', 'p02-a1111-itxt.png'],
  dreamshaper: ['p03-comfyui.png'],
  'night city neon': ['p03-comfyui.png'],
  '!!!': [],
  '  ': [],
}

const EXPECTED_FIELDS = {
  'p01-a1111.png': {
    prompt: 'masterpiece, 1girl, cherry blossoms',
    negative: 'lowres',
    model: 'AnythingV5',
    seed: '111',
  },
  'p02-a1111-itxt.png': {
    prompt: '1girl, red dress, silver hair, garden',
    negative: 'bad hands',
    model: 'AnythingV5',
    seed: '222',
  },
  'p03-comfyui.png': { prompt: 'night city, neon, rainy', negative: 'blurry, lowres', model: 'dreamshaper', seed: '333' },
  'p04-novelai.png': { prompt: '1girl, silver hair, moon', negative: 'bad anatomy', model: 'NovelAI', seed: '444' },
  'p05-plain.png': { prompt: '', negative: '', model: '', seed: '' },
  'p06-other.jpg': { prompt: '', negative: '', model: '', seed: '' },
}

// --- テスト本体 -----------------------------------------------------------------

const failures = []
let checks = 0
function check(name, ok, detail) {
  checks += 1
  if (ok) {
    console.log(`ok   ${name}`)
  } else {
    failures.push(name)
    console.log(`FAIL ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
  }
}
function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error(`exe not found: ${EXE} (run: cd poc/tauri/src-tauri && cargo build --release)`)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'taggedviewer-poc-e2e-'))
  const lib = path.join(work, 'lib')
  const models = path.join(work, 'models')
  fs.mkdirSync(lib, { recursive: true })
  fs.mkdirSync(models, { recursive: true })
  for (const [name, data] of Object.entries(FIXTURES)) fs.writeFileSync(path.join(lib, name), data)

  const appEnv = {
    ...process.env,
    TAGGEDVIEWER_POC_MODELS: REAL_MODEL ? path.join(ROOT, 'test_models') : models,
    ...(REAL_MODEL ? {} : { TAGGEDVIEWER_OFFLINE: '1' }),
    ...(process.env.E2E_FORCE_CPU === '1' ? { TAGGEDVIEWER_POC_PROVIDER: 'cpu' } : {}),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `${process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ?? ''} --remote-debugging-port=9223`.trim(),
    // 失敗したときの調査用にアプリのログを stderr へ出す (E2E は失敗時に表示する)
    TAGGEDVIEWER_DEBUG: '1',
    // 実ユーザーのデータを読まないよう、userData (APPDATA) を一時フォルダに隔離する
    APPDATA: E2E_USER_DATA,
  }
  const children = []
  let logs = ''
  const spawnApp = () => {
    const proc = spawn(EXE, ['--library', lib], {
      cwd: work,
      env: appEnv,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    proc.stderr.on('data', (d) => {
      logs += d.toString()
    })
    children.push(proc)
    return proc
  }
  const connect = async (proc) => {
    let browser
    // CI の初回起動は遹いので、最大 60 秒待つ
    for (let i = 0; i < 240 && !browser; i++) {
      if (proc.exitCode !== null) break
      try {
        browser = await chromium.connectOverCDP(CDP_URL)
      } catch {
        await sleep(250)
      }
    }
    if (!browser) {
      const detail = [
        `exitCode=${proc.exitCode}`,
        proc.signalCode ? `signal=${proc.signalCode}` : '',
        logs.trim() ? `stderr tail:\n${logs.slice(-4000)}` : '(no stderr)',
      ]
        .filter(Boolean)
        .join('\n')
      throw new Error(`CDP connect failed (port 9223)\n${detail}`)
    }
    let page
    for (let i = 0; i < 80 && !page; i++) {
      for (const p of browser.contexts().flatMap((c) => c.pages())) {
        try {
          if (await p.evaluate(() => !!(window.electron && window.electron.ipcRenderer))) {
            page = p
            break
          }
        } catch {}
      }
      if (!page) await sleep(250)
    }
    if (!page) throw new Error('PoC page not found')
    return { browser, page }
  }

  let child = spawnApp()
  let browser
  try {
    const first = await connect(child)
    browser = first.browser
    const page = first.page

    const invoke = (channel, ...args) =>
      page.evaluate(([c, a]) => window.electron.ipcRenderer.invoke(c, ...a), [channel, args])
    const images = async () => (await invoke('db:getImages', 1000, 0, 'name', 'asc')).images
    const find = async (name) => (await images()).find((i) => basename(i.filepath) === name)
    const waitFor = async (fn, timeoutMs) => {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        if (await fn()) return Date.now() - start
        await sleep(150)
      }
      return -1
    }
    const search = async (query, filter = { all: [], any: [], none: [] }, limit = 100, offset = 0) => {
      const res = await invoke('db:searchImagesByPrompt', query, limit, offset, 'name', 'asc', filter)
      return { total: res.total, files: res.images.map((i) => basename(i.filepath)).sort() }
    }
    const indexAll = async () => {
      for (let i = 0; i < 30; i++) {
        const res = await invoke('prompt:index')
        if (!res.stopped) return res
        await sleep(200)
      }
      throw new Error('prompt:index kept returning stopped')
    }

    await page.waitForLoadState('domcontentloaded')
    const initialWait = await waitFor(async () => (await images()).length === 6, 20000)
    check('起動時に画像 6 枚を登録する', initialWait >= 0, (await images()).length)

    await page.evaluate(() => {
      window.__scanComplete = 0
      window.__scanCompleteAtStart = 0
      window.electron.ipcRenderer.on('scan:complete', () => {
        window.__scanComplete += 1
      })
    })

    // --- プロンプト索引と FTS 検索 ---
    const indexResult = await indexAll()
    check('prompt:index が 6 枚を索引化する', same(indexResult, { indexed: 6, failed: 0, stopped: false }), indexResult)

    const idByFile = {}
    for (const img of await images()) idByFile[basename(img.filepath)] = img.id

    // --- アプリの素性・メタデータ・コピー・サムネイル ---
    check('app:getVersion が 2.0.0 を返す', (await invoke('app:getVersion')) === '2.0.0', await invoke('app:getVersion'))
    const meta = await invoke('image:getMetadata', (await find('p01-a1111.png')).filepath)
    check(
      'image:getMetadata が寸法・形式・テキストを返す',
      !!meta && meta.width === 32 && meta.height === 32 && meta.format === 'png' &&
        meta.text && meta.text.parameters.includes('cherry blossoms'),
      meta
    )
    check('image:getMetadata は未登録パスに null を返す', (await invoke('image:getMetadata', path.join(work, 'nope.png'))) === null)
    const copiedDir = path.join(work, 'copied')
    const copyResult = await invoke('images:fileOperation', {
      imageIds: [idByFile['p01-a1111.png']],
      targetDir: copiedDir,
      mode: 'copy',
    })
    check(
      'images:fileOperation (copy) がファイルをコピーする',
      copyResult.copied === 1 && copyResult.failed === 0 && fs.existsSync(path.join(copiedDir, 'p01-a1111.png')),
      copyResult
    )

    const thumbSize = async (file) =>
      page.evaluate((filepath) => {
        const normalized = filepath
          .replace(/\\/g, '/')
          .split('/')
          .map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ':'))
          .join('/')
        const url = `http://media.localhost${normalized.startsWith('/') ? '' : '/'}${normalized}?size=thumb`
        return new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
          img.onerror = () => reject(new Error('thumb load failed'))
          img.src = url
        })
      }, file.filepath)
    const p05 = await find('p05-plain.png')
    const fastThumb = await thumbSize(p05)
    check(
      'サムネイル (fast) は長い辺 256 で正方形の枠に収まる (64x32 → 256x128)',
      fastThumb.width === 256 && fastThumb.height === 128,
      fastThumb
    )
    await invoke('settings:set', { thumbnailQuality: 'high' })
    // 同じ URL の画像は文書内のメモリキャッシュから来るので、再読み込みして取り直す
    await page.reload({ waitUntil: 'domcontentloaded' })
    for (let i = 0; i < 40; i++) {
      const ready = await page.evaluate(() => !!(window.electron && window.electron.ipcRenderer)).catch(() => false)
      if (ready) break
      await sleep(100)
    }
    // 再読み込みで消えた監視用のカウンタを付け直す
    await page.evaluate(() => {
      window.__scanComplete = 0
      window.electron.ipcRenderer.on('scan:complete', () => {
        window.__scanComplete += 1
      })
    })
    const highThumb = await thumbSize(p05)
    check(
      'サムネイル (high) も縦横比を保って枠に収まる (64x32 → 256x128)',
      highThumb.width === 256 && highThumb.height === 128,
      highThumb
    )
    await invoke('settings:set', { thumbnailQuality: 'fast' })
    for (const [file, expected] of Object.entries(EXPECTED_FIELDS)) {
      const row = await invoke('prompt:getForImage', idByFile[file])
      const got = row && {
        prompt: row.prompt,
        negative: row.negative,
        model: row.model,
        seed: row.seed,
      }
      check(`prompt:getForImage ${file}`, same(got, expected) && !!row.indexed_at, got)
    }
    for (const [query, expected] of Object.entries(EXPECTED_SEARCH)) {
      const got = await search(query)
      check(`FTS 検索 "${query}"`, same(got.files, [...expected].sort()) && got.total === expected.length, got)
    }

    await invoke('db:addTagsToImages', [idByFile['p04-novelai.png']], ['onlyp04'])
    const filtered = await search('1girl', { all: ['onlyp04'], any: [], none: [] })
    check('FTS 検索とタグ条件の併用', same(filtered.files, ['p04-novelai.png']) && filtered.total === 1, filtered)
    const page1 = await search('1girl', { all: [], any: [], none: [] }, 1, 0)
    const page2 = await search('1girl', { all: [], any: [], none: [] }, 1, 1)
    check(
      'FTS 検索のページング (limit 1 / offset 0,1)',
      same(page1, { total: 3, files: ['p01-a1111.png'] }) && same(page2, { total: 3, files: ['p02-a1111-itxt.png'] }),
      { page1, page2 }
    )

    // --- ファイル監視による自動同期 ---
    const settings0 = await invoke('settings:get')
    check('watchEnabled の既定値は false', settings0.watchEnabled === false, settings0.watchEnabled)
    await invoke('settings:set', { watchEnabled: true })
    await sleep(800)

    // 追加
    const scanBeforeAdd = await page.evaluate(() => window.__scanComplete)
    fs.copyFileSync(path.join(lib, 'p01-a1111.png'), path.join(lib, 'w-added.png'))
    const addWait = await waitFor(async () => !!(await find('w-added.png')), 12000)
    check('監視: 追加した画像が DB に登録される', addWait >= 0, addWait)
    check('監視: 追加で scan:complete が送られる', (await page.evaluate(() => window.__scanComplete)) > scanBeforeAdd)

    const addedId = (await find('w-added.png')).id
    for (let i = 0; i < 30; i++) {
      const row = await invoke('prompt:getForImage', addedId)
      if (row && row.indexed_at) break
      await indexAll()
      await sleep(300)
    }
    const addedPrompt = await invoke('prompt:getForImage', addedId)
    check('監視: 追加した画像のプロンプトが索引化される', !!addedPrompt && addedPrompt.prompt.includes('cherry'), addedPrompt)
    const afterAddSearch = await search('cherry')
    check(
      '監視: 追加した画像がプロンプト検索に出る',
      same(afterAddSearch.files, ['p01-a1111.png', 'w-added.png'].sort()),
      afterAddSearch
    )

    // 差し替え (mtime 更新)
    const mtimeBefore = (await find('w-added.png')).file_modified_at
    await sleep(1100)
    // copyFileSync は Windows でコピー元の mtime を引き継ぐことがあるため、書き込んで mtime を現在時刻にする
    fs.writeFileSync(path.join(lib, 'w-added.png'), fs.readFileSync(path.join(lib, 'p02-a1111-itxt.png')))
    const changedAt = new Date()
    fs.utimesSync(path.join(lib, 'w-added.png'), changedAt, changedAt)
    const changeWait = await waitFor(async () => {
      const row = await find('w-added.png')
      return row && row.file_modified_at !== mtimeBefore
    }, 12000)
    const changedRow = await find('w-added.png')
    check(
      '監視: 差し替えると mtime が更新される',
      changeWait >= 0 && changedRow.file_modified_at !== mtimeBefore,
      { changeWait, mtimeBefore, changedRow }
    )
    if (REAL_MODEL) {
      // 実モデルでは監視の同期からそのまま再タグ付けまで進む
      const retagWait = await waitFor(async () => {
        const row = await find('w-added.png')
        return row && row.processed === true
      }, 60000)
      const retagged = await find('w-added.png')
      check('監視: 差し替えると再処理され、タグ付けまで終わる', retagWait >= 0 && !!retagged && retagged.processed === true, retagWait)
    } else {
      check('監視: 差し替えると再処理待ち (processed=false) になる', changedRow.processed === false, changedRow.processed)
    }

    // 削除
    fs.rmSync(path.join(lib, 'w-added.png'))
    const removeWait = await waitFor(async () => !(await find('w-added.png')), 12000)
    check('監視: 削除した画像が DB から消える', removeWait >= 0 && (await images()).length === 6, removeWait)
    const afterRemoveSearch = await search('red dress')
    check(
      '監視: 削除した画像がプロンプト検索からも消える',
      same(afterRemoveSearch.files, ['p02-a1111-itxt.png']),
      afterRemoveSearch
    )

    // サブフォルダの追加とフォルダごとの削除
    fs.mkdirSync(path.join(lib, 'sub'), { recursive: true })
    await sleep(800)
    fs.copyFileSync(path.join(lib, 'p04-novelai.png'), path.join(lib, 'sub', 'w-sub.png'))
    const subAddWait = await waitFor(async () => !!(await find('w-sub.png')), 12000)
    check('監視: サブフォルダに追加した画像が登録される', subAddWait >= 0 && (await images()).length === 7, subAddWait)
    fs.rmSync(path.join(lib, 'sub'), { recursive: true, force: true })
    const subRemoveWait = await waitFor(async () => !(await find('w-sub.png')), 12000)
    check(
      '監視: サブフォルダを削除すると配下の画像も DB から消える',
      subRemoveWait >= 0 && (await images()).length === 6,
      subRemoveWait
    )

    // 無視するファイル
    const countBeforeIgnore = (await images()).length
    const scanBeforeIgnore = await page.evaluate(() => window.__scanComplete)
    fs.copyFileSync(path.join(lib, 'p01-a1111.png'), path.join(lib, '.watch-hidden.png'))
    fs.writeFileSync(path.join(lib, 'watch-note.txt'), 'hello')
    fs.mkdirSync(path.join(lib, '.watch-dir'), { recursive: true })
    fs.copyFileSync(path.join(lib, 'p01-a1111.png'), path.join(lib, '.watch-dir', 'w-hidden.png'))
    await sleep(4200)
    check('監視: 隠しファイル・非画像・隠しフォルダは無視する', (await images()).length === countBeforeIgnore)
    check(
      '監視: 無視したイベントでは scan:complete が増えない',
      (await page.evaluate(() => window.__scanComplete)) === scanBeforeIgnore
    )

    // watchEnabled を切る
    await invoke('settings:set', { watchEnabled: false })
    await sleep(800)
    fs.copyFileSync(path.join(lib, 'p01-a1111.png'), path.join(lib, 'w-disabled.png'))
    await sleep(4200)
    check('監視: watchEnabled=false では追加が反映されない', !(await find('w-disabled.png')) && (await images()).length === 6)

    // --- 実モデルでのタグ付け (opt-in: E2E_REAL_MODEL=1) ---
    if (REAL_MODEL) {
      const beforeTag = await images()
      await invoke('images:retag', beforeTag.map((i) => i.id))
      const tagWait = await waitFor(async () => {
        const rows = await images()
        return rows.length > 0 && rows.every((i) => i.processed)
      }, 180000)
      const afterTag = await images()
      check(
        '実モデル: 全画像のタグ付けが完了する',
        tagWait >= 0 && afterTag.every((i) => i.processed),
        afterTag.map((i) => [basename(i.filepath), i.processed])
      )
      const first = afterTag[0]
      const tags = await invoke('db:getTagsForImage', first.id)
      check(
        '実モデル: 画像にタグが付く',
        Array.isArray(tags) && tags.length > 0,
        Array.isArray(tags) ? tags.slice(0, 5).map((t) => t.name) : tags
      )
    }

    // --- 設定の永続化と単一インスタンス ---
    await invoke('settings:set', { threadCount: 5, thumbnailQuality: 'high' })
    await browser.close()
    child.kill()
    await new Promise((resolve) => {
      if (child.exitCode !== null) resolve()
      else child.once('exit', resolve)
      setTimeout(resolve, 5000)
    })
    await sleep(600)
    child = spawnApp()
    const second = await connect(child)
    browser = second.browser
    const restartedPage = second.page
    const invoke2 = (channel, ...args) =>
      restartedPage.evaluate(([c, a]) => window.electron.ipcRenderer.invoke(c, ...a), [channel, args])
    await restartedPage.waitForLoadState('domcontentloaded')
    const savedSettings = await invoke2('settings:get')
    check(
      '設定が再起動後も残る (threadCount / thumbnailQuality / watchEnabled)',
      savedSettings.threadCount === 5 &&
        savedSettings.thumbnailQuality === 'high' &&
        savedSettings.watchEnabled === false,
      savedSettings
    )
    // 2 重起動は既存ウィンドウを残してすぐ終了する
    const secondInstance = spawnApp()
    const exited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 6000)
      secondInstance.once('exit', () => {
        clearTimeout(timer)
        resolve(true)
      })
    })
    check('単一インスタンス: 2 重起動のプロセスはすぐ終了する', exited)
    const stillAlive = await invoke2('app:getVersion')
    check('単一インスタンス: 先のプロセスは動き続ける', stillAlive === '2.0.0', stillAlive)
  } finally {
    await browser?.close().catch(() => {})
    for (const proc of children) {
      if (proc.exitCode === null) proc.kill()
    }
    try {
      fs.rmSync(work, { recursive: true, force: true })
      fs.rmSync(E2E_USER_DATA, { recursive: true, force: true })
    } catch {}
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} failed / ${checks} checks`)
    for (const name of failures) console.error(` - ${name}`)
    if (logs.trim()) console.error(`\n--- app stderr (tail) ---\n${logs.slice(-2000)}`)
    process.exit(1)
  }
  console.log(`\nall ${checks} checks passed`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
