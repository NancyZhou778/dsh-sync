import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fsp from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const I = require('../src/index.js').__internals
const sh = (args, cwd) => new Promise((res, rej) => {
  execFile('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, o, er) => e ? rej(new Error(args.join(' ') + ': ' + String(er || e.message).slice(-300))) : res(String(o)))
})
const gitNoUser = (args, cwd) => sh(['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], cwd)

test('syncSpec: voice group defaults union, obeys toggle and backup strategy', () => {
  const roots = {
    dshSkills: '/d', agentsSkills: '/a', agentsLock: '/l', homeAgentsSkills: '/h',
    sessions: '/s', settingsFile: '/st', profiles: '/p', voiceDir: '/v',
  }
  const base = { syncSkills: false, syncSessions: false, syncSettings: false, syncPlugins: false }
  const voice = I.syncSpec({ ...base, syncVoice: true, voiceStrategy: 'union' }, roots)
  assert.deepEqual(voice.map(g => g.name), ['voice'])
  assert.deepEqual(voice[0].sources.map(s => s.to), ['voice/voice.md', 'voice/voice-corpus.md'])
  assert.equal(I.resolveLivePath(voice, 'voice/voice.md'), '/v/voice.md')
  assert.equal(I.resolveLivePath(voice, 'voice/voice-corpus.md'), '/v/voice-corpus.md')
  const off = I.syncSpec({ ...base, syncVoice: false, voiceStrategy: 'union' }, roots)
  assert.equal(off.length, 0)
  const b = I.syncSpec({ ...base, syncVoice: true, voiceStrategy: 'backup' }, roots, 'i1')
  assert.equal(b[0].sources[0].to, 'backup/i1/voice/voice.md')
  const snap = I.snapshotMirrorSpec({ snapshotSkills: false }, roots, 'i1', 'snap1')
  const v = snap.find(g => g.name === 'voice')
  assert.ok(v, 'snapshot mirror includes voice')
  assert.equal(v.sources[0].to, 'snapshots/snap1/voice/voice.md')
})

test('defaultRoots: settingsFile = current profile cordis.patch.yml and voiceDir is exposed', async () => {
  const tmp = await fsp.mkdtemp(join(tmpdir(), 'dshsync-roots-'))
  const prevHome = process.env.DSH_HOME, prevDir = process.env.DSH_PROFILE_DIR, prevProf = process.env.DSH_PROFILE
  const restore = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try {
    process.env.DSH_HOME = join(tmp, 'dsh')
    process.env.DSH_PROFILE_DIR = join(tmp, 'dsh', 'profiles', 'desktop')
    delete process.env.DSH_PROFILE
    const r = I.defaultRoots()
    assert.equal(r.settingsFile, join(tmp, 'dsh', 'profiles', 'desktop', 'cordis.patch.yml'))
    assert.equal(r.voiceDir, join(tmp, 'dsh', 'guizang-design'))
  } finally {
    restore('DSH_HOME', prevHome); restore('DSH_PROFILE_DIR', prevDir); restore('DSH_PROFILE', prevProf)
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
})

test('runPush: GitHub remote fast-forwards main with git, no PR REST call', async () => {
  const tmp = await fsp.mkdtemp(join(tmpdir(), 'dshsync-ghdirect-'))
  const bare = join(tmp, 'remote.git')
  const repoDir = join(tmp, 'repo')
  const live = join(tmp, 'live')
  const seed = join(tmp, 'seed')
  const url = 'https://github.com/dshsync-fixture/dshsync-fixture.git'
  await sh(['init', '--bare', '-b', 'main', bare])
  await fsp.mkdir(seed, { recursive: true })
  await fsp.writeFile(join(seed, '.gitattributes'), '*.jsonl merge=union\n')
  await sh(['init', '-b', 'main'], seed)
  await gitNoUser(['add', '-A'], seed)
  await gitNoUser(['commit', '-m', 'seed'], seed)
  await sh(['push', bare, 'main'], seed)
  await fsp.mkdir(join(live, '.dsh', 'skills', 'alpha'), { recursive: true })
  await fsp.writeFile(join(live, '.dsh', 'skills', 'alpha', 'SKILL.md'), '# alpha\n')
  await fsp.mkdir(join(live, '.dsh', 'profiles', 'desktop'), { recursive: true })
  await fsp.writeFile(join(live, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'), 'model: smoke\n')
  await fsp.mkdir(join(live, '.dsh', 'guizang-design'), { recursive: true })
  await fsp.writeFile(join(live, '.dsh', 'guizang-design', 'voice.md'), 'voice smoke\n')
  await fsp.writeFile(join(live, '.dsh', 'guizang-design', 'voice-corpus.md'), 'corpus smoke\n')
  const roots = {
    dshSkills: join(live, '.dsh', 'skills'), agentsSkills: join(live, '.nope-agents'),
    agentsLock: join(live, '.nope-lock'), homeAgentsSkills: join(live, '.nope-home-agents'),
    sessions: join(live, '.nope-s'),
    settingsFile: join(live, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'),
    profiles: join(live, '.nope-p'), voiceDir: join(live, '.dsh', 'guizang-design'),
  }
  const eff = { repoUrl: url, branch: 'main', gitBinary: 'git', syncSkills: true, syncSessions: false, syncSettings: true, syncPlugins: false, syncVoice: true, skillsStrategy: 'union', settingsStrategy: 'union', voiceStrategy: 'union', token: '' }
  const state = { instanceId: 'gh-direct-host' }
  assert.equal(I.detectRepoProvider(url).kind, 'github')
  assert.equal(I.parseRepoUrl(url), null)
  const oldCount = process.env.GIT_CONFIG_COUNT, oldKey = process.env.GIT_CONFIG_KEY_0, oldVal = process.env.GIT_CONFIG_VALUE_0
  try {
    process.env.GIT_CONFIG_COUNT = '1'
    process.env.GIT_CONFIG_KEY_0 = 'url.' + pathToFileURL(bare).href + '.insteadOf'
    process.env.GIT_CONFIG_VALUE_0 = url
    const r = await I.runPush('git', eff, { repoDir, instanceId: state.instanceId, state, logger: { warn() {}, info() {} }, roots })
    assert.equal(r.pushed, true)
    assert.equal(r.merged, true)
    assert.equal(r.via, 'github-direct')
    assert.equal(r.prSkipped, undefined)
    assert.equal(state.lastPushedBranch, null)
    assert.equal(state.lastPrNumber, null)
    const mainSha = (await sh(['rev-parse', 'main'], bare)).trim()
    assert.equal(state.lastSyncedCommit, mainSha)
    assert.equal((await sh(['show', 'main:skills/dsh/alpha/SKILL.md'], bare)).trim(), '# alpha')
    assert.equal((await sh(['show', 'main:settings/cordis.patch.yml'], bare)).trim(), 'model: smoke')
    assert.equal((await sh(['show', 'main:voice/voice.md'], bare)).trim(), 'voice smoke')
    assert.equal((await sh(['show', 'main:voice/voice-corpus.md'], bare)).trim(), 'corpus smoke')
    const refs = await sh(['ls-remote', '--heads', bare], tmp)
    assert.ok(refs.includes('refs/heads/main'))
    assert.ok(!refs.includes('refs/heads/sync/'), 'temporary sync branch is deleted after ff main')
  } finally {
    for (const [k, v] of [['GIT_CONFIG_COUNT', oldCount], ['GIT_CONFIG_KEY_0', oldKey], ['GIT_CONFIG_VALUE_0', oldVal]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
})
