const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const read = name => fs.readFileSync(__dirname + '/' + name,'utf8')

// Stands in for anything a page hands out: every property and result is another stand-in, and whatever a script sets stays set.
function standIn() {
  const kept = new Map([[Symbol.iterator, () => [].values()], [Symbol.toPrimitive, () => 0]])
  return new Proxy(function () {}, {
    get: (_, key) => kept.has(key) ? kept.get(key) : kept.set(key,standIn()).get(key),
    set: (_, key, value) => { kept.set(key,value); return true },
    apply: standIn,
    construct: standIn
  })
}

// Only a downloaded copy has the first, and only an open tower the second.
const absent = ['packedLayout','buyLevel']

// Runs the scripts of index.html in the order the page lists them, then tells them that all have loaded.
function load(search, hash) {
  const elements = new Map(), waiting = []
  const byId = id => elements.get(id) ?? elements.set(id,standIn()).get(id)
  const shown = []
  byId('modal').showModal = () => shown.push(byId('modalTitle').textContent)
  const document = standIn()
  Object.assign(document,{
    getElementById:id => absent.includes(id) ? null : byId(id), querySelectorAll:() => [],
    documentElement:{ dataset:{}, classList:{ add() {} } },
    addEventListener:(type, act) => { if (type === 'DOMContentLoaded') waiting.push(act) }
  })
  const page = {
    document, URLSearchParams, URL, structuredClone, performance, setTimeout() {}, clearTimeout() {},
    location:{ search, hash, protocol:'https:' }, localStorage:{ getItem:() => null, setItem() {}, removeItem() {} },
    addEventListener() {}, requestAnimationFrame() {}, cancelAnimationFrame() {}, innerWidth:900, innerHeight:600, devicePixelRatio:1,
    ...Object.fromEntries(['matchMedia','navigator','history','Path2D','ResizeObserver','Option','Node','Element'].map(name => [name,standIn()]))
  }
  page.window = page
  vm.createContext(page)
  for (const [, name] of read('index.html').matchAll(/<script[^>]* src="([^"]+)"/g)) vm.runInContext(read(name),page,{ filename:name })
  for (const act of waiting) act()
  return shown
}

test('Make it yours opens the editor from its own link, and no other address does', () => {
  assert.deepEqual(load('?campaign=classic','#make'),['Make it yours'])
  assert.deepEqual(load('?campaign=classic',''),[])
})

// Minimal DOM tree with class/descendant selector matching for campaign keyboard tests.
class FakeNode {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase()
    this.className = ''
    this.children = []
    this.parentNode = null
    this.attrs = {}
    this.dataset = new Proxy({}, {
      get: (_, key) => this.attrs['data-' + key],
      set: (_, key, value) => { this.attrs['data-' + key] = String(value); return true }
    })
    this.style = { setProperty() {}, removeProperty() {} }
    this.textContent = ''
    this.hidden = false
    this.disabled = false
    this.clientWidth = 1280
    this.clientHeight = 800
    this.offsetWidth = 40
    this.offsetHeight = 40
    this.classList = {
      add: (...names) => { for (const name of names) if (!this.hasClass(name)) this.className = (this.className + ' ' + name).trim() },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => name && !names.includes(name)).join(' ') },
      toggle: (name, on) => { (on === undefined ? !this.hasClass(name) : !!on) ? this.classList.add(name) : this.classList.remove(name) },
      contains: name => this.hasClass(name)
    }
  }
  hasClass(name) { return this.className.split(/\s+/).includes(name) }
  get firstChild() { return this.children[0] || null }
  append(...items) {
    for (const item of items) {
      if (item == null || item === '') continue
      if (typeof item === 'string') { this.textContent += item; continue }
      item.parentNode = this
      this.children.push(item)
    }
  }
  prepend(...items) {
    const nodes = []
    for (const item of items) if (item && typeof item !== 'string') { item.parentNode = this; nodes.push(item) }
    this.children.unshift(...nodes)
  }
  replaceChildren(...items) {
    this.children = []
    this.textContent = ''
    this.append(...items)
  }
  setAttribute(key, value) { this.attrs[key] = String(value) }
  getAttribute(key) { return key in this.attrs ? this.attrs[key] : null }
  removeAttribute(key) { delete this.attrs[key] }
  toggleAttribute(key, on) { if (on === false) delete this.attrs[key]; else this.attrs[key] = '' }
  addEventListener() {}
  click() { if (!this.disabled && this.onclick) this.onclick({ target: this, detail: 1, preventDefault() {}, stopPropagation() {} }) }
  contains(node) { while (node) { if (node === this) return true; node = node.parentNode } return false }
  closest(selector) { let node = this; while (node) { if (node.matches(selector)) return node; node = node.parentNode } return null }
  matches(selector) {
    const matchSimple = (node, simple) => {
      if (!node) return false
      const classes = [...simple.matchAll(/\.([\w-]+)/g)].map(match => match[1])
      const tag = simple.match(/^([a-z]+)/i)?.[1]
      if (tag && node.tagName.toLowerCase() !== tag.toLowerCase()) return false
      return classes.every(name => node.hasClass(name))
    }
    return selector.split(',').some(part => {
      const tokens = part.trim().split(/\s+/)
      if (!matchSimple(this, tokens.at(-1))) return false
      let cursor = this.parentNode
      for (let i = tokens.length - 2; i >= 0; i--) {
        while (cursor && !matchSimple(cursor, tokens[i])) cursor = cursor.parentNode
        if (!cursor) return false
        cursor = cursor.parentNode
      }
      return true
    })
  }
  querySelectorAll(selector) {
    const out = []
    const walk = node => { for (const child of node.children) { if (child.matches(selector)) out.push(child); walk(child) } }
    walk(this)
    return out
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
  getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 } }
  set innerHTML(html) {
    this.children = []
    const stack = [this]
    for (const [, close, tag, attrs] of html.matchAll(/<(\/)?([a-z0-9-]+)([^>]*)>/gi)) {
      if (close) { if (stack.length > 1) stack.pop(); continue }
      const node = new FakeNode(tag)
      const classes = attrs.match(/class="([^"]+)"/)
      if (classes) node.className = classes[1]
      stack.at(-1).append(node)
      if (!attrs.endsWith('/') && !['input','br','hr'].includes(tag)) stack.push(node)
    }
  }
}

function mountCampaign(gold = 200, plan = []) {
  const keyListeners = []
  let raf = null
  let now = 1e5
  const document = {
    title: '', hidden: false, activeElement: null,
    documentElement: new FakeNode('html'),
    createElement: tag => new FakeNode(tag),
    addEventListener: (type, fn) => { if (type === 'keydown') keyListeners.push(fn) }
  }
  const page = {
    document, URLSearchParams, URL, structuredClone, setTimeout() {}, clearTimeout() {},
    performance: { now: () => now },
    requestAnimationFrame: fn => { raf = fn },
    getComputedStyle: () => ({ scrollPaddingTop: '0', scrollPaddingRight: '0', scrollPaddingBottom: '0', scrollPaddingLeft: '0', bottom: '0' }),
    ResizeObserver: class { observe() {} },
    reducedMotion: { matches: true },
    descriptions: { dart: 'Rapid fire', cannon: 'Splash', frost: 'Slow', storm: 'Chain' },
    shipNames: { red: 'Scout', blue: 'Fighter', yellow: 'Speeder', green: 'Gunship', boss: 'Mothership' },
    Art: new Proxy({}, { get: () => new FakeNode('canvas') }),
    copyArt: () => new FakeNode('canvas'),
    techIcon: () => new FakeNode('canvas'),
    prepareTurret() {},
    pathTip: () => '',
    SiegeArt: { icon: () => new FakeNode('canvas'), field: () => ({ setMap() {}, resize() {}, draw() {}, animate() {}, reset() {} }), weapon: () => 'tracer' },
    SiegeMaps: { choose: () => [], more: () => new FakeNode('div'), address: () => '' },
    VoiceNote: { around: () => new FakeNode('div') },
    Invite: { copy() {}, send() {} },
    SiegeSound: { open: () => ({ wake() {}, tone() {}, chime() {}, shot() {}, conduct() {}, toggle() {}, toggleMusic() {}, muted: true, music: false }), mood: () => ({}) }
  }
  page.window = page.globalThis = page
  vm.createContext(page)
  for (const name of ['rules.js','blitz.js','game.js','progress.js','hero.js','command.js','mothership.js','forces.js','siege.js','siege-save.js','siege-share.js','siege-advice.js','siege-view.js','siege-ui.js']) {
    vm.runInContext(read(name), page, { filename: name })
  }
  const SiegeScreen = vm.runInContext('SiegeScreen', page)
  const store = new Map()
  const initial = vm.runInContext('Siege.create("standard", 1, "vega")', page)
  const SiegeSave = vm.runInContext('SiegeSave', page)
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) }
  const slot = SiegeSave.slot('standard', 'vega')
  const start = JSON.parse(JSON.stringify({
    rank: 0, merit: 0, skills: [], hero: [initial.hero.x, initial.hero.y], salvage: 0, tech: [],
    towers: initial.game.towers, wave: 0, gold, lives: 20, pops: 0, charge: 0, strikes: 0,
    totalDamage: 0, waveDamage: 0, bestShot: 0, waveBest: 0, retries: 0, contracts: 0, spent: 0,
    swarms: 0, barrage: 0, nuked: false, seed: 1, nukes: 0
  }))
  store.set(slot, JSON.stringify({ start, plan }))

  const root = new FakeNode('div')
  SiegeScreen(root, 'standard', storage, { map: 'vega' })
  const tick = (advance = 500) => { now += advance; raf(now) }
  const press = (key, code = 'Digit' + key) => { for (const fn of keyListeners) fn({ key, code, preventDefault() {} }); tick() }
  return { root, store, slot, tick, press }
}

test('number keys build on an empty site and upgrade a selected level 1 or 2 tower in the campaign', () => {
  // Start with enough credits to build a Pulse tower (60) and upgrade it to level 3 (60 + 60).
  const { root, store, slot, tick, press } = mountCampaign(200)
  tick(0)
  const pads = root.querySelectorAll('.siege-pad')
  root.querySelector('.siege-board').onclick({ target: pads[2], detail: 0 })
  tick(100)
  press('2')
  assert.deepEqual(JSON.parse(store.get(slot)).plan, [{ kind: 'build', pad: 2, id: 'dart' }])
  press('1')
  assert.deepEqual(JSON.parse(store.get(slot)).plan, [{ kind: 'build', pad: 2, id: 'dart' }, { kind: 'upgrade', pad: 2 }])
  press('1')
  assert.deepEqual(JSON.parse(store.get(slot)).plan, [{ kind: 'build', pad: 2, id: 'dart' }, { kind: 'upgrade', pad: 2 }, { kind: 'upgrade', pad: 2 }])
})

test('undoing while choosing a platoon partner leaves merge mode cleanly without crashing', () => {
  const { root, store, slot, tick, press } = mountCampaign(400, [
    { kind: 'build', pad: 1, id: 'infantry' },
    { kind: 'upgrade', pad: 1, id: 'marksman' },
    { kind: 'build', pad: 2, id: 'infantry' },
    { kind: 'upgrade', pad: 2, id: 'marksman' }
  ])
  tick(0)
  const pads = root.querySelectorAll('.siege-pad')
  root.querySelector('.siege-board').onclick({ target: pads[2], detail: 0 })
  tick(100)
  press('m', 'KeyM')
  assert.ok(root.querySelector('.siege-pact'))

  // Undoing the second Marksman removes the partner match; platoon mode closes and M does not throw.
  press('z', 'KeyZ')
  assert.equal(!!root.querySelector('.siege-pact'), false)
  assert.doesNotThrow(() => press('m', 'KeyM'))

  // Undoing again removes the squad on site 2; the frame loop renders the empty site without crashing.
  press('z', 'KeyZ')
  assert.equal(JSON.parse(store.get(slot)).plan.length, 2)
  assert.ok(root.querySelector('.siege-card'))
})
