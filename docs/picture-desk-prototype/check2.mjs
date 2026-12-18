import fs from 'fs'
const src = ['A', 'B', 'C'].map((x) => fs.readFileSync('tpl2/logic' + x + '.js', 'utf8')).join('').replace('__DATA__', fs.readFileSync('data2.json', 'utf8'))
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary')
const W = +(process.argv[2] || 3887), H = +(process.argv[3] || 2518)
globalThis.window = { innerWidth: W, innerHeight: H, addEventListener() {}, removeEventListener() {} }
class DCLogic { constructor(p) { this.props = p || {} } setState(o) { Object.assign(this.state, typeof o === 'function' ? o(this.state) : o) } }
const Component = new Function('DCLogic', src + '\nreturn Component')(DCLogic)
const tpl = fs.readFileSync('tpl2/template.html', 'utf8')
// holes with their loop scope
const tokens = [...tpl.matchAll(/<sc-for list="\{\{ ([\w.]+) \}\}" as="(\w+)"[^>]*>|<\/sc-for>|\{\{ ([\w.]+) \}\}/g)]
function check(c, label) {
  const v = c.renderVals(), stack = [], miss = new Set(), unseen = new Set()
  const get = (path) => { const p = path.split('.'); let root = p[0], o; const sc = [...stack].reverse().find((s) => s.as === root); if (sc) { if (!sc.item) return { skip: true }; o = sc.item } else { if (!(root in v)) return { miss: true }; o = v[root] } for (const k of p.slice(1)) { if (o == null || !(k in Object(o))) return { miss: true }; o = o[k] } return { val: o } }
  for (const m of tokens) {
    if (m[0] === '</sc-for>') { stack.pop(); continue }
    if (m[1]) { const r = get(m[1]); if (r.miss) miss.add('LIST ' + m[1]); const list = r.val; if (!r.skip && !r.miss && !Array.isArray(list)) miss.add('NOTLIST ' + m[1]); stack.push({ as: m[2], item: Array.isArray(list) && list.length ? list[0] : null, name: m[1] }); if (Array.isArray(list) && !list.length) unseen.add(m[1]); continue }
    if (m[3] === 'true' || m[3] === 'false') continue
    const r = get(m[3]); if (r.miss) miss.add(m[3] + ' (in ' + (stack.map((s) => s.name).join('>') || 'top') + ')'); else if (!r.skip && r.val === undefined) miss.add('UNDEF ' + m[3])
  }
  console.log(label, miss.size ? 'MISSING: ' + [...miss].join(', ') : 'ok', '| empty lists:', [...unseen].join(' '))
  return v
}
const ev = (x, y) => ({ clientX: x * 800, clientY: y * 450, pointerId: 1, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }), setPointerCapture() {}, parentNode: { parentNode: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }), setPointerCapture() {} } } }, stopPropagation() {}, preventDefault() {} })
const c = new Component({}); c.componentDidMount()
let v = check(c, 'default')
const Y = c.lay(); console.log('layout', W + 'x' + H, 'T', Y.T, 'tabbed', Y.tabbed, 'pic', Y.PW + 'x' + Y.PH, 'cw', Y.cw, 'stageH', Y.stageH, 'bar', Y.BAR, '\n lib', Y.rLib, '\n layers', Y.rLayers, '\n hist', Y.rHist, '\n rec', Y.rRec, '\n stage', Y.rStage, '\n bar', Y.rBar, '\n insp', Y.rInsp, '\n out', Y.rOut)
// falcon: pick, words, apply by hand
c.down(ev(0.59, 0.6)); c.up(ev(0.59, 0.6)); v = check(c, 'falcon picked'); console.log(' target', v.target, v.tsub, '| acts', v.acts.map((a) => a.label).join(' '), '| hint', v.hintText, '|', v.optText)
c.useHint(); c.addWords(); c.libRef({ id: 'night' })({ stopPropagation() {} }); v = check(c, 'queue'); console.log(' queue', c.state.queue.map((q) => q.label))
let d = JSON.parse(JSON.stringify(c.state.doc)); for (const q of c.state.queue) console.log(' run', q.label, JSON.stringify(c.run(q, d))); c.commit(d, 'Falcon wings', 'nb', '38 s', { queue: [] })
// camel blanket colour
c.down(ev(0.2, 0.4)); c.up(ev(0.2, 0.4)); c.down(ev(0.08, 0.42)); c.up(ev(0.08, 0.42)); c.act('colour')(); v = check(c, 'part + colour'); console.log(' target', v.target, v.tsub, 'pColour', v.pColour); v.swatches[0].go()
d = JSON.parse(JSON.stringify(c.state.doc)); for (const q of c.state.queue) console.log(' run', q.label, JSON.stringify(c.run(q, d))); c.commit(d, 'blanket', 'nb', '', { queue: [] })
// man: move to snap, fit
c.down(ev(0.3, 0.6)); c.move(ev(0.42, 0.55)); c.move(ev(0.435, 0.53)); c.up(ev(0.435, 0.53)); v = check(c, 'man moved'); console.log(' man', c.L('man').dx, c.L('man').dy, 'offer', v.hasOffer, v.offerLabel, '|', c.state.hist[c.state.hi].label, '| props', v.lx0, v.ly0, v.lw, v.lh)
c.offerFit(); d = JSON.parse(JSON.stringify(c.state.doc)); console.log(' run', JSON.stringify(c.run(c.state.queue[0], d))); c.commit(d, 'fit', 'nb', '', { queue: [] })
// layer props, develop on a layer and on the whole
c.pickRow({ kind: 'layer', id: 'camel' })(); v = c.renderVals(); v.setOp({ target: { value: '70' } }); c.layerEnd(); v.secs[0].rows[0].set({ target: { value: '0.5' } }); c.devEnd(); c.layerDo('flipX')(); c.layerDo('dup')(); v = check(c, 'camel dev'); console.log(' camel filter', v.imgs.find((i) => /url/.test(i.filter))?.filter, '| layers', c.state.doc.layers.map((l) => l.id).join(','))
c.letGo(); v = c.renderVals(); v.looks[3].go(); v = check(c, 'look vintage'); console.log(' whole', v.imgs[0].filter, 'vig', v.vigOn, v.vigBg, 'grain', v.grainOn, v.grainOp, '| edited', v.secs.filter((s) => s.edited).map((s) => s.label).join(','))
c.auto(); v = c.renderVals(); console.log(' auto', JSON.stringify(c.state.doc.dev)); v.secs[6].rows[0].set({ target: { value: '80' } }); c.devEnd(); v = c.renderVals(); console.log(' sharpen', v.imgs[0].filter, v.k0); v.secs[5].wheels[0].setSat({ target: { value: '40' } }); v.secs[4].bands[2].set({ target: { value: '30' } }); c.devEnd(); c.devReset(null)()
// light, camera, depth, frames, turn
c.setTool('light')(); v = check(c, 'light tool'); c.lightAdd(); d = JSON.parse(JSON.stringify(c.state.doc)); console.log(' run', JSON.stringify(c.run(c.state.queue[0], d))); c.commit(d, 'blue', 'nb', '', { queue: [] })
c.setTool('camera')(); v = check(c, 'camera tool'); c.setTool('brush')(); check(c, 'brush'); c.setTool('erase')(); check(c, 'erase')
c.pickFrame('phone')(); v = check(c, 'frame phone'); console.log(' frame', v.fTall, v.fA, v.fS, v.fName, '|', v.fHint)
c.pickFrame('1:1')(); v = check(c, 'frame 1:1'); c.setTool('pick')()
c.toggleDepth(); v = check(c, 'depth'); console.log(' depth', v.picT, v.imgs[1].transform, v.persp); c.toggleDepth()
c.docDo('cw')(); v = check(c, 'turned'); console.log(' cvT', v.cvT); c.undo()
c.setState({ pageDev: 'phone' }); check(c, 'page phone'); c.setState({ pageDev: 'desktop' })
c.setState({ prompt: 'Make it bigger, 200px, and no people' }); c.reviewNow(); v = check(c, 'review'); console.log(' review', v.reviewRows.map((r) => r.t.slice(0, 30)))
for (const tab of ['pick', 'style', 'new', 'combine']) { c.setState({ shelfTab: tab }); v = c.renderVals(); console.log(' tab', tab, v.cards.length, v.cards.slice(0, 4).map((x) => x.name).join(', ')) }
c.setState({ shelfTab: 'pick' }); v = c.renderVals(); v.cards[2].go(); v = check(c, 'recipe product'); console.log(' plan', v.recName, '|', v.planRows.map((p) => p.t).join(' | '), '|', v.addLabel)
v.cards[5].go(); v = check(c, 'recipe preset'); console.log(' preset', v.recName, '|', v.recNote, '|', v.recText.slice(0, 60))
// other docs and desks
c.openDoc('room')(); v = check(c, 'room'); console.log(' room', v.picW, v.picH, 'found', v.found.length, v.planRows.map((p) => p.t).join(' | '), v.addLabel)
c.recipeAdd(); d = JSON.parse(JSON.stringify(c.state.doc)); for (const q of c.state.queue) console.log(' run', JSON.stringify(c.run(q, d))); c.setState({ queue: [] })
c.openDoc('new')(); v = check(c, 'new picture'); c.setState({ prompt: 'A dallah on a tray' }); c.addWords(); console.log(' new queue', c.state.queue.map((q) => q.label)); c.setState({ queue: [] })
c.openDoc('hero')(); v = check(c, 'hero again'); console.log(' hist', v.hist.length, v.hist[0].label)
c.setState({ desk: 'sheet' }); v = check(c, 'sheet'); console.log(' sheet', v.sheetW, v.sheetH, v.cells.length, v.gridCards.length); for (const n of Object.keys(v.gridCards)) { v.gridCards[n].go(); check(c, ' grid ' + v.gridCards[n].name) }
c.libClick({ id: 'night' })(); console.log(' sheet slots', c.state.sheet.slots)
c.setState({ desk: 'film' }); v = check(c, 'film'); c.libClick({ id: 'night' })(); c.libClick({ id: 'sultan' })(); v.vgroups[0].items[1].go(); v = check(c, 'film filled'); console.log(' film', v.filmW, v.filmFacts, v.fCost, v.fIngs.length)
c.setState({ desk: 'brand' }); v = check(c, 'brand'); v.delivs[9].go(); v = check(c, 'brand recipe'); console.log(' brand', v.delivName, v.delivFacts, v.delivW, v.delivH)
c.setState({ desk: 'picture', focus: true }); v = check(c, 'focus'); console.log(' focus pic', v.picW, v.picH); c.setState({ focus: false })
// product recipe
{ const c2 = new Component({}); c2.setState({ recipe: 'r:product' }); c2.recipeAdd(); console.log('product queue', c2.state.queue.map((q) => q.verb + ':' + q.label)); const d = JSON.parse(JSON.stringify(c2.state.doc)); console.log(' lift', JSON.stringify(c2.run(c2.state.queue[0], d)), d.layers.map((l) => l.id).join(',')) }
console.log('DONE')
