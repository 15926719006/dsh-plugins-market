/**
 * 会议信息判断的测试：会议软件识别、默认标题、信息行。
 *
 * 只测纯函数；`probeFrontWindow` / `probeOsVersion` 依赖系统权限与版本，不在这里跑。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultTitleFor, describeMeeting, pickMeetingApp } from '../src/host/meeting-info.js'

test('从正在放声音的进程里认出 Teams', () => {
  const app = pickMeetingApp([
    { name: 'afplay', bundleId: '', pid: 100 },
    { name: 'Microsoft Teams', bundleId: 'com.microsoft.teams2', pid: 200 },
  ])
  assert.equal(app.kind, 'Microsoft Teams')
  assert.equal(app.name, 'Microsoft Teams')
  assert.equal(app.pid, 200)
  assert.equal(app.viaBrowser, false)
})

test('腾讯会议 / 钉钉 / 飞书 / Zoom 按名字和 bundle 都能认', () => {
  assert.equal(pickMeetingApp([{ name: 'wemeetapp', bundleId: 'com.tencent.meeting', pid: 1 }]).kind, '腾讯会议')
  assert.equal(pickMeetingApp([{ name: 'DingTalk', bundleId: 'com.alibaba.DingTalkMac', pid: 2 }]).kind, '钉钉')
  assert.equal(pickMeetingApp([{ name: 'Lark', bundleId: 'com.larksuite.lark', pid: 3 }]).kind, '飞书')
  assert.equal(pickMeetingApp([{ name: 'zoom.us', bundleId: 'us.zoom.xos', pid: 4 }]).kind, 'Zoom')
})

test('只有浏览器在放声音时标成网页会议', () => {
  const app = pickMeetingApp([{ name: 'Google Chrome', bundleId: 'com.google.Chrome', pid: 9 }])
  assert.equal(app.kind, 'Google Chrome')
  assert.equal(app.viaBrowser, true)
})

test('认不出来就用第一个，空数组返回 null', () => {
  const app = pickMeetingApp([{ name: 'afplay', bundleId: '', pid: 7 }])
  assert.equal(app.kind, 'afplay')
  assert.equal(app.viaBrowser, false)
  assert.equal(pickMeetingApp([]), null)
  assert.equal(pickMeetingApp(null), null)
})

test('默认标题带上会议软件', () => {
  const date = new Date(2026, 11, 7, 15, 56, 0)
  assert.equal(defaultTitleFor({ kind: 'Microsoft Teams' }, date), 'Microsoft Teams 会议 12-07 15:56')
  assert.equal(defaultTitleFor(null, date), '会议 12-07 15:56')
  assert.equal(defaultTitleFor({ kind: '' }, date), '会议 12-07 15:56')
})

test('会议信息行：软件、路线、设备，缺的字段不硬凑', () => {
  const rows = describeMeeting({
    app: { kind: 'Microsoft Teams', name: 'Microsoft Teams', bundleId: 'com.microsoft.teams2', viaBrowser: false },
    speakerMode: 'system-only',
    inputDevice: 'MacBook Pro麦克风',
    outputDevice: 'MacBook Pro扬声器',
    osVersion: '15.5',
    hostname: 'Nemo.local',
    frontApp: 'Microsoft Teams',
    frontWindow: '周会',
    playingApps: [{ name: 'Microsoft Teams' }, { name: 'Music' }],
  })
  const labels = rows.map((row) => row.label)
  assert.deepEqual(labels, ['会议软件', 'Bundle ID', '同时放声音', '录音路线', '麦克风', '输出设备', '前台应用', 'macOS', '主机'])
  const route = rows.find((row) => row.label === '录音路线')
  assert.equal(route.value, '只听系统声音（对方）')
  const front = rows.find((row) => row.label === '前台应用')
  assert.equal(front.value, 'Microsoft Teams · 周会')
  // 没有设备名时不要出现空值行
  const sparse = describeMeeting({ speakerMode: 'dual', app: null })
  assert.deepEqual(sparse.map((row) => row.label), ['录音路线'])
  assert.equal(sparse[0].value, '系统声音 + 麦克风（双轨）')
})

test('回声过滤数量也写进信息行', () => {
  const rows = describeMeeting({ speakerMode: 'dual', echoDropped: 411 })
  const echo = rows.find((row) => row.label === '回声过滤')
  assert.equal(echo.value, '丢掉 411 条麦克风重复句')
})
