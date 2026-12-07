/**
 * 会议信息：这场会是哪个软件在放声音、用的什么设备、前台开着什么窗口。
 *
 * 数据来源分三块：
 * - 采集器（Swift / CoreAudio HAL）：默认输入输出设备名、正在输出声音的进程、系统版本。
 *   这是「会议软件」最可靠的来源 —— 谁在往声卡送数据，谁就是会议软件。
 * - osascript：前台 App 与窗口标题（没给辅助功能权限就拿不到，不影响录音）。
 * - Node 自身：录了哪几路、开录/结束时间。
 *
 * 纯判断逻辑（`pickMeetingApp` / `formatMeetingLines` / `defaultTitleFor`）与系统探测分开，
 * 方便单测；探测失败一律降级成 null，不让录音因为拿不到信息而失败。
 */
import { execFile } from 'node:child_process'

/** 常见会议软件：名字与 bundle id 都参与匹配（bundle 更准，名字用来兜住命令行进程）。 */
export const MEETING_APPS = [
  { kind: 'Microsoft Teams', pattern: /teams/iu, bundle: /com\.microsoft\.teams/iu },
  { kind: '腾讯会议', pattern: /tencent ?meeting|wemeet|腾讯会议/iu, bundle: /com\.tencent\.(meeting|wemeet)/iu },
  { kind: '钉钉', pattern: /dingtalk|钉钉/iu, bundle: /com\.alibaba\.(dingtalk|android)/iu },
  { kind: '飞书', pattern: /feishu|lark|飞书/iu, bundle: /(bytedance\.feishu|larksuite|feishu)/iu },
  { kind: 'Zoom', pattern: /zoom/iu, bundle: /us\.zoom|zoom\.us/iu },
  { kind: 'Webex', pattern: /webex/iu, bundle: /com\.cisco/iu },
  { kind: 'FaceTime', pattern: /facetime/iu, bundle: /com\.apple\.FaceTime/iu },
  { kind: 'Slack', pattern: /slack/iu, bundle: /com\.tinyspeck\.slack/iu },
  { kind: '微信', pattern: /wechat|微信/iu, bundle: /com\.tencent\.xinWeChat/iu },
]

/** 浏览器里开网页会议时，只有浏览器会出现在放声音的进程里。 */
const BROWSERS = [
  { kind: 'Google Chrome', pattern: /google chrome|chrome/iu },
  { kind: 'Safari', pattern: /safari/iu },
  { kind: 'Arc', pattern: /\barc\b/iu },
  { kind: 'Edge', pattern: /microsoft edge/iu },
]

/**
 * 从「正在放声音的进程」里挑出会议软件。
 *
 * @param {Array<{ name?: string, bundleId?: string, pid?: number }>} playingApps
 * @returns {{ kind: string, name: string, bundleId: string, pid: number|null, viaBrowser: boolean } | null}
 */
export function pickMeetingApp(playingApps) {
  const apps = Array.isArray(playingApps) ? playingApps : []
  const normalized = apps
    .filter((app) => app !== null && typeof app === 'object')
    .map((app) => ({
      name: typeof app.name === 'string' ? app.name : '',
      bundleId: typeof app.bundleId === 'string' ? app.bundleId : '',
      pid: Number.isInteger(app.pid) ? app.pid : null,
    }))
    .filter((app) => app.name !== '' || app.bundleId !== '')
  if (normalized.length === 0) return null

  for (const app of normalized) {
    for (const known of MEETING_APPS) {
      if (known.pattern.test(app.name) || known.pattern.test(app.bundleId)
        || (app.bundleId !== '' && known.bundle.test(app.bundleId))) {
        return { kind: known.kind, name: app.name, bundleId: app.bundleId, pid: app.pid, viaBrowser: false }
      }
    }
  }
  // 浏览器只说明「声音是它放的」，会议软件还得看窗口标题，因此单独标一下。
  for (const app of normalized) {
    for (const browser of BROWSERS) {
      if (browser.pattern.test(app.name)) {
        return { kind: browser.kind, name: app.name, bundleId: app.bundleId, pid: app.pid, viaBrowser: true }
      }
    }
  }
  const first = normalized[0]
  return { kind: first.name, name: first.name, bundleId: first.bundleId, pid: first.pid, viaBrowser: false }
}

/** `12-07 15:56`（本地时间）。 */
function stampOf(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 没改标题时用的默认标题：带上会议软件，比「会议 2026-12-07 15:56」更好认。
 *
 * @param {{ kind?: string } | null} meeting
 * @param {Date} date
 * @returns {string}
 */
export function defaultTitleFor(meeting, date = new Date()) {
  const stamp = stampOf(date)
  const kind = typeof meeting?.kind === 'string' ? meeting.kind.trim() : ''
  if (kind === '') return `会议 ${stamp}`
  return `${kind} 会议 ${stamp}`
}

/** 设备名、系统版本这些一句话能说清的信息。 */
export function describeMeeting(meeting) {
  if (meeting === null || typeof meeting !== 'object') return []
  const rows = []
  const push = (label, value) => {
    if (typeof value === 'string' && value.trim() !== '') rows.push({ label, value: value.trim() })
  }
  const app = meeting.app ?? null
  if (app !== null) {
    push('会议软件', app.viaBrowser === true ? `${app.name}（网页会议）` : app.name)
    if (typeof app.bundleId === 'string' && app.bundleId !== '') push('Bundle ID', app.bundleId)
  }
  const others = Array.isArray(meeting.playingApps)
    ? meeting.playingApps.filter((item) => item !== null && typeof item.name === 'string' && item.name !== '')
    : []
  if (others.length > 1) push('同时放声音', others.map((item) => item.name).slice(0, 4).join('、'))
  push('录音路线', meeting.speakerMode === 'dual' ? '系统声音 + 麦克风（双轨）' : '只听系统声音（对方）')
  push('麦克风', meeting.inputDevice)
  push('输出设备', meeting.outputDevice)
  if (meeting.frontApp !== null && meeting.frontApp !== undefined) {
    push('前台应用', meeting.frontWindow === undefined || meeting.frontWindow === null || meeting.frontWindow === ''
      ? meeting.frontApp
      : `${meeting.frontApp} · ${meeting.frontWindow}`)
  }
  push('macOS', meeting.osVersion)
  push('主机', meeting.hostname)
  if (Number.isInteger(meeting.echoDropped) && meeting.echoDropped > 0) {
    push('回声过滤', `丢掉 ${meeting.echoDropped} 条麦克风重复句`)
  }
  return rows
}

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 4000, maxBuffer: 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error !== null) {
        error.stdout = stdout
        error.stderr = stderr
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

/** macOS 产品版本（`15.5`），拿不到返回 null。 */
export async function probeOsVersion() {
  try {
    const { stdout } = await execFileAsync('/usr/bin/sw_vers', ['-productVersion'])
    const version = stdout.trim()
    return version === '' ? null : version
  } catch {
    return null
  }
}

/**
 * 前台 App 与窗口标题。需要「辅助功能」权限；没有权限时返回 null 让上层降级，
 * 不要为了拿一个标题把开录流程卡住。
 *
 * @returns {Promise<{ frontApp: string, frontWindow: string } | null>}
 */
export async function probeFrontWindow() {
  const script = [
    'tell application "System Events"',
    '  set frontProcess to first application process whose frontmost is true',
    '  set appName to name of frontProcess',
    '  set windowName to ""',
    '  try',
    '    set windowName to name of front window of frontProcess',
    '  end try',
    '  return appName & "\u001f" & windowName',
    'end tell',
  ].join('\n')
  try {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script])
    const [frontApp, frontWindow] = stdout.replace(/\n$/u, '').split('\u001f')
    if (typeof frontApp !== 'string' || frontApp === '') return null
    return { frontApp, frontWindow: frontWindow ?? '' }
  } catch {
    return null
  }
}

/**
 * 汇总一场会的系统信息。所有探测都带兜底，失败只是字段为空。
 *
 * @param {{ info?: object | null, startedAt?: Date, speakerMode?: 'dual' | 'system-only' }} options
 * @returns {Promise<object>}
 */
export async function collectMeetingInfo({ info = null, startedAt = new Date(), speakerMode = 'system-only' } = {}) {
  const playingApps = Array.isArray(info?.playingApps)
    ? info.playingApps.filter((item) => item !== null && typeof item === 'object')
    : []
  const [front, osVersion] = await Promise.all([
    probeFrontWindow(),
    typeof info?.osVersion === 'string' && info.osVersion !== '' ? Promise.resolve(info.osVersion) : probeOsVersion(),
  ])
  const app = pickMeetingApp(playingApps)
  return {
    app,
    playingApps,
    speakerMode,
    inputDevice: typeof info?.inputDevice === 'string' ? info.inputDevice : null,
    outputDevice: typeof info?.outputDevice === 'string' ? info.outputDevice : null,
    osVersion: osVersion ?? null,
    hostname: typeof info?.hostname === 'string' ? info.hostname : null,
    frontApp: front?.frontApp ?? null,
    frontWindow: front?.frontWindow ?? null,
    capturedAt: startedAt.toISOString(),
  }
}
