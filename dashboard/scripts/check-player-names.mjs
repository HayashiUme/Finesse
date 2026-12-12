import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

// Render the actual name consumers, while keeping network and application state deterministic.
const require = createRequire(import.meta.url)
const passThrough = ({ children }) => React.createElement(React.Fragment, null, children)
const empty = () => null
const t = (key, values) => [key, ...Object.values(values ?? {})].join(' ')
let stateIndex = 0
let stateOverrides = {}
let snapshot
const modules = {
  react: { ...React, useState(initial) { const index = stateIndex++; return [Object.hasOwn(stateOverrides, index) ? stateOverrides[index] : initial, empty] } },
  '@tanstack/react-query': { useQueryClient: () => ({}), useQuery: ({ queryKey: [key] }) => ({ isSuccess: true, data: key === 'snapshot' ? snapshot : [] }) },
  'react-i18next': { useTranslation: () => ({ t, i18n: { resolvedLanguage: 'en' } }) },
  '../../components/Motion.tsx': { MotionContent: passThrough, Presence: passThrough, TabBar: empty, Toast: passThrough },
  '../../components/AppShell.tsx': { default: passThrough },
  '../../components/ProcessGauge.tsx': { default: empty },
  '../../lib/api.ts': {},
  '../../localization/i18n.ts': { errorMessage: String },
  '../connections/ConnectionUI.tsx': { Modal: ({ title, children }) => React.createElement('section', null, React.createElement('h2', null, title), children) },
  './useRealtime.ts': { useRealtime: () => false },
  '../auth/auth.tsx': { useAuth: () => ({ sessions: {} }) },
  '../reports/ReportsPanel.tsx': { default: empty },
  '../plugins/PluginsPanel.tsx': { default: empty },
  '../interface/InterfacePage.tsx': { default: empty },
  '../extensions/ExtensionsPanel.tsx': { default: empty },
}
function load(path) {
  const module = { exports: {} }
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(source, { module, exports: module.exports, Intl, require: id => id.endsWith('.css') ? {} : (modules[id] ?? require(id)) })
  return module.exports
}
modules['../management/ManagementPanels.tsx'] = load('../src/features/management/ManagementPanels.tsx')
const { PlayerDetails } = modules['../management/ManagementPanels.tsx']
const { default: ServerWorkspace } = load('../src/features/servers/ServerWorkspace.tsx')
const connection = { id: 'test', name: 'Test server', baseUrl: 'http://localhost:8097' }
const escapeText = value => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' })[char])
const payloads = [
  '<img src=x onerror="alert(1)">',
  '</button><script>alert(1)</script>',
  '<svg/onload=alert(1)>',
  '&lt;img src=x onerror=alert(1)&gt;',
  '<size=200%><color=#39c5bb>HostOnly</color></size>',
  `Miku & friends "host" 'player'`,
]
let checks = 0
for (const name of payloads) {
  const player = { clientId: 1, name, gameCode: 'ABCDEF', isHost: true, inGame: false }
  const game = { code: 'ABCDEF', state: 'NotStarted', playerCount: 1, maxPlayers: 15, hostName: name, players: [player], isPublic: true }
  snapshot = { players: [player], games: [game], onlinePlayers: 1, activeGames: 0, totalGames: 1 }
  for (const [label, component, props, overrides] of [
    ['player list', ServerWorkspace, { connection, view: 'players' }, {}],
    ['room cards', ServerWorkspace, { connection, view: 'games' }, {}],
    ['room host and players', ServerWorkspace, { connection, view: 'games' }, { 2: game.code }],
    ['player details', PlayerDetails, { connection, player }, {}],
    ['kick dialog title', ServerWorkspace, { connection, view: 'players' }, { 4: player }],
  ]) {
    stateIndex = 0; stateOverrides = overrides
    const html = renderToStaticMarkup(React.createElement(component, props))
    assert.ok(html.includes(escapeText(name)), `${label}: name must be escaped text: ${name}`)
    assert.ok(!html.includes(name), `${label}: unescaped name must not become markup: ${name}`)
    checks++
  }
}
console.log(`${checks} player-name rendering checks passed.`)
