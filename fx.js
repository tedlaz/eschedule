// fx.js — motion and live touches on top of the app. It wraps the global render
// functions and changes no data: the app works the same without it.

const _calm = window.matchMedia('(prefers-reduced-motion: reduce)')
let _fxView = null // first day of the last render
let _fxCells = {} // cell key → content at the last render

function _fxSnapshot() {
  const out = {}
  document.querySelectorAll('#scheduleTable td.day-cell').forEach((td) => {
    const k = `${td.dataset.vat}_${td.dataset.date}`
    out[k] = JSON.stringify(data.shifts[k] || null)
  })
  return out
}

const _fxRenderGrid = renderGrid
window.renderGrid = function () {
  const before = new Map([...document.querySelectorAll('#scheduleTable [data-emp]')].map((c) => [c.dataset.emp, c.parentElement.getBoundingClientRect().top]))
  const active = document.activeElement?.closest?.('#scheduleTable td.day-cell')?.dataset
  _fxRenderGrid()
  const table = document.getElementById('scheduleTable')
  if (!table || !viewStart) return
  // Redrawing the table would lose the keyboard position
  if (active) table.querySelector(`td.day-cell[data-vat="${active.vat}"][data-date="${active.date}"]`)?.focus({ preventScroll: true })

  const view = formatDate(viewStart)
  const cells = _fxSnapshot()
  if (view !== _fxView) _fxEnter(table, _fxView !== null && view < _fxView)
  else if (!_calm.matches) {
    _fxChanged(table, cells)
    _fxReorder(table, before)
  }
  _fxView = view
  _fxCells = cells
  fxNowLine()
}

// New week: bars unfold in reading order, from the side we are moving towards
let _fxEnterTimer = null
function _fxEnter(table, backwards) {
  clearTimeout(_fxEnterTimer)
  if (_calm.matches) return
  table.classList.remove('enter', 'from-left')
  ;[...table.rows].forEach((tr, r) => {
    tr.style.setProperty('--row', Math.min(r, 14))
    if (r < 60) [...tr.cells].forEach((td, c) => td.style.setProperty('--col', backwards ? 7 - c : c))
  })
  void table.offsetWidth // restart the animations
  table.classList.add('enter')
  table.classList.toggle('from-left', backwards)
  // Later redraws of the same week must not replay it
  _fxEnterTimer = setTimeout(() => table.classList.remove('enter', 'from-left'), 1400)
}

// Same week: only what changed moves
function _fxChanged(table, cells) {
  table.classList.remove('enter', 'from-left')
  let n = 0
  table.querySelectorAll('td.day-cell').forEach((td) => {
    const k = `${td.dataset.vat}_${td.dataset.date}`
    if (!(k in _fxCells) || _fxCells[k] === cells[k] || k === _fxDragKey) return
    td.style.setProperty('--wait', `${Math.min(n++ * 18, 700)}ms`)
    td.classList.add('cell-changed')
  })
}

// A dragged shift is already where the hand left it
let _fxDragKey = null
const _fxMouseUp = handleShiftBarMouseUp
window.handleShiftBarMouseUp = function (e) {
  _fxDragKey = dragState ? `${dragState.employeeId}_${dragState.dateStr}` : null
  _fxMouseUp(e)
  _fxDragKey = null
}

// Rows glide to their new place
function _fxReorder(table, before) {
  const rows = [...table.querySelectorAll('[data-emp]')]
  const moved = rows
    .filter((c) => before.has(c.dataset.emp))
    .map((c) => [c.parentElement, before.get(c.dataset.emp) - c.parentElement.getBoundingClientRect().top])
    .filter(([, dy]) => Math.abs(dy) > 12)
  if (rows.length !== before.size || !moved.length) return
  moved.forEach(([tr, dy]) =>
    tr.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' }),
  )
}

// ─── Now ──────────────────────────────────────────────────────────────────
function fxNowLine() {
  const wrap = document.querySelector('.grid-wrapper')
  const table = document.getElementById('scheduleTable')
  wrap.querySelector('.now-line')?.remove()
  const now = new Date()
  const col = [0, 1, 2, 3, 4, 5, 6].find((i) => plusDaysISO(formatDate(viewStart), i) === formatDate(now))
  if (col === undefined) return
  const th = table.tHead?.rows[0].cells[col + 1]
  const cell = table.tBodies[0]?.querySelector(`td.day-cell:nth-child(${col + 2})`)
  if (!th) return
  th.classList.remove('sunday-header', 'holiday-header')
  th.classList.add('today-header')
  const axis = dayAxis(formatDate(now))
  const min = now.getHours() * 60 + now.getMinutes()
  if (!cell || axis.closed || min < axis.start || min > axis.end) return
  const line = document.createElement('div')
  line.className = 'now-line'
  line.style.left = `${th.offsetLeft + (th.offsetWidth * (min - axis.start)) / (axis.end - axis.start)}px`
  line.style.top = `${table.tHead.offsetHeight}px`
  line.style.height = `${table.tBodies[0].offsetHeight}px`
  wrap.appendChild(line)
}

setInterval(() => viewStart && fxNowLine(), 60000)
