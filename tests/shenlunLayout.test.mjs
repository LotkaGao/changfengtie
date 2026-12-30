import test from 'node:test'
import assert from 'node:assert/strict'
import {
  layoutShenlun,
  layoutShenlunArticle,
  sanitizeShenlunText,
  SHENLUN,
  SAMPLE_SHENLUN_TEXT,
} from '../src/core/shenlunLayout.ts'
import { buildStoreZip } from '../src/core/zipStore.ts'

test('empty input produces 0 slots and 6 count markers', () => {
  const res = layoutShenlun('')
  assert.equal(res.slots.length, 0)
  assert.equal(res.usedCells, 0)
  assert.equal(res.overflowCount, 0)
  assert.equal(res.markers.length, 6)
  assert.deepEqual(
    res.markers.map((m) => m.label),
    ['100', '200', '300', '400', '500', '600'],
  )
})

test('essay continuation page shifts markers to 700..1200', () => {
  const res = layoutShenlun('', 600)
  assert.deepEqual(
    res.markers.map((m) => m.label),
    ['700', '800', '900', '1000', '1100', '1200'],
  )
})

test('closing punctuation shares the last cell of previous line instead of starting a new line', () => {
  const text = '一'.repeat(25) + '。二'
  const res = layoutShenlun(text)
  const period = res.slots.find((s) => s.ch === '。')
  const second = res.slots.find((s) => s.ch === '二')
  assert.ok(period)
  assert.ok(second)
  assert.equal(period.row, 0)
  assert.equal(period.col, 24)
  assert.equal(second.row, 1)
  assert.equal(second.col, 0)
})

test('overflow beyond 600 cells is truncated and returns overflowText', () => {
  const text = '申'.repeat(615)
  const res = layoutShenlun(text)
  assert.equal(res.slots.length, SHENLUN.capacity)
  assert.equal(res.usedCells, SHENLUN.capacity)
  assert.equal(res.overflowCount, 15)
  assert.equal(res.overflowText, '申'.repeat(15))
})

test('sample text fits cleanly within single 600-cell page', () => {
  const res = layoutShenlun(SAMPLE_SHENLUN_TEXT)
  assert.equal(res.overflowCount, 0)
  assert.ok(res.usedCells > 400 && res.usedCells <= 600)
})

test('long article auto-paginates across multiple pages with markers capped at 1200', () => {
  const text = '申'.repeat(1350)
  const res = layoutShenlunArticle(text)
  assert.equal(res.pages.length, 3)
  assert.equal(res.totalUsedCells, 1350)
  assert.equal(res.pages[0].markers[5].label, '600')
  assert.equal(res.pages[1].markers[5].label, '1200')
  assert.equal(res.pages[2].markers[5].label, '600')
  assert.equal(res.pages[2].slots.length, 150)
})

test('extraBlankPages appends blank continuation sheets after content', () => {
  const res = layoutShenlunArticle('申论练习', 1)
  assert.equal(res.pages.length, 2)
  assert.equal(res.pages[1].slots.length, 0)
  assert.equal(res.pages[1].markers[0].label, '700')
  assert.equal(res.pages[1].markers[5].label, '1200')
})

test('deleting middle page of multi-page article removes only that page text', () => {
  const raw = '甲'.repeat(600) + '乙'.repeat(600) + '丙'.repeat(100)
  const res = layoutShenlunArticle(raw)
  assert.equal(res.pages.length, 3)
  const p2 = res.pages[1]
  const nextRaw = raw.slice(0, p2.srcStart) + raw.slice(p2.srcEnd)
  const after = layoutShenlunArticle(nextRaw)
  assert.equal(after.pages.length, 2)
  assert.equal(after.pages[0].slots[0].ch, '甲')
  assert.equal(after.pages[1].slots[0].ch, '丙')
})

test('Shenlun numeric runs use 1/4 + 3/4 half-grid equal spacing while isolated digits stay centered', () => {
  const res = layoutShenlunArticle('1.推动2026年12345热线第5届')
  const slots = res.pages[0].slots
  assert.equal(slots[0].ch, '1.')
  // 12345 occupies 3 cells with strictly equal 0.5-cell (3.8mm) horizontal spacing
  const d1 = slots.find((s) => s.ch === '1')
  const d2 = slots.find((s) => s.ch === '2' && s.col >= 6)
  const d3 = slots.find((s) => s.ch === '3')
  const d4 = slots.find((s) => s.ch === '4')
  const d5 = slots.find((s) => s.ch === '5' && s.col <= 10)
  assert.ok(d1 && d2 && d3 && d4 && d5)
  assert.equal(+(d2.x - d1.x).toFixed(2), 3.8)
  assert.equal(+(d3.x - d2.x).toFixed(2), 3.8)
  assert.equal(+(d4.x - d3.x).toFixed(2), 3.8)
  assert.equal(+(d5.x - d4.x).toFixed(2), 3.8)
  // Isolated digit '5' in '第5届' stays centered at col + 0.5
  const isolated5 = slots.filter((s) => s.ch === '5').at(-1)
  assert.ok(isolated5)
  assert.equal(
    +isolated5.x.toFixed(3),
    +(SHENLUN.x0 + (isolated5.col + 0.5) * SHENLUN.cell).toFixed(3),
  )
})

test('Shenlun adjacent quote and dot punctuation share a single cell', () => {
  const res = layoutShenlunArticle('指出：“引凤归巢”，成效显著。”')
  const tokens = res.pages[0].slots.map((s) => s.ch)
  assert.deepEqual(tokens, ['指', '出', '：“', '引', '凤', '归', '巢', '”，', '成', '效', '显', '著', '。”'])
})

test('end-of-line squeezed double punctuation stacks vertically inside the 25th cell', () => {
  const text = '一'.repeat(24) + '化”，二'
  const res = layoutShenlunArticle(text)
  const slots = res.pages[0].slots
  const quote = slots.find((s) => s.ch === '”')
  const comma = slots.find((s) => s.ch === '，')
  assert.ok(quote && comma)
  assert.equal(quote.row, 0)
  assert.equal(quote.col, 24)
  assert.equal(comma.row, 0)
  assert.equal(comma.col, 24)
  const rightEdge = SHENLUN.x0 + SHENLUN.cols * SHENLUN.cell
  assert.ok(quote.x < rightEdge - 0.8)
  assert.ok(comma.x < rightEdge - 0.8)
  assert.ok(quote.y < comma.y)
})

test('ASCII 6-dot ellipsis normalizes into standard 2-cell Chinese ellipsis', () => {
  const res = layoutShenlunArticle('难题......这些')
  const tokens = res.pages[0].slots.map((s) => s.ch)
  assert.deepEqual(tokens, ['难', '题', '…', '…', '这', '些'])
  assert.equal(sanitizeShenlunText('难题......这些'), '难题……这些')
})

test('sanitizeShenlunText strips decorative symbols and emoji while keeping Shenlun text intact', () => {
  const dirty = '▲推动高质量发展⬛️\n★1.坚持以人民为中心！🔥（2026年）'
  assert.equal(
    sanitizeShenlunText(dirty),
    '推动高质量发展\n1.坚持以人民为中心！（2026年）',
  )
})

test('buildStoreZip creates valid ZIP archive with local headers and EOCD', () => {
  const enc = new TextEncoder()
  const zip = buildStoreZip([
    { name: '长风贴-第1页.png', data: enc.encode('PNG1') },
    { name: '长风贴-第2页.png', data: enc.encode('PNG22') },
  ])
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // Local file header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50)
  // EOCD signature PK\x05\x06 at tail
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50)
  // Entry count = 2
  assert.equal(view.getUint16(zip.length - 12, true), 2)
})
