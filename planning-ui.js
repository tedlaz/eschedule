// planning-ui.js — planning settings modal, employee planning fields,
// and the generator preview. Logic lives in planning.js.

let _planDraft = null // edited copy of data.planning, stored only on save
let _planPeriod = -1 // -1 = regular hours, else index into _planDraft.periods
let _generated = null // last generator result shown in the preview
let _generatorUndo = null // [{key, before, after}] of the last apply
let _generatorAnchors = {} // {vat: rotateFrom} stored by the last apply

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

// ─── Settings modal ───────────────────────────────────────────────────────

function openPlanningModal() {
  _planDraft = JSON.parse(JSON.stringify(normalizePlanning(data.planning)))
  _planPeriod = -1
  _demInit()
  // What is still drawn from the previous draft may point to Sundays or periods that are gone
  document.querySelectorAll('#planningModal .sched-tab-panel').forEach((el) => (el.innerHTML = ''))
  planTabSwitch('hours')
  document.getElementById('planningModal').classList.add('active')
}

function planTabSwitch(name) {
  ;['hours', 'demand', 'sundays'].forEach((t) => {
    document.getElementById(`planTab-${t}`).classList.toggle('active', t === name)
    document.getElementById(`planPanel-${t}`).classList.toggle('active', t === name)
  })
  renderPlanHours()
  renderPlanDemand()
  renderPlanSundays()
}

function _timeInput(value, path, label) {
  return `<input type="text" class="plan-time" maxlength="5" placeholder="HH:MM" aria-label="${label}" value="${escHtml(value)}" onchange="planSetTime(this,'${path}')">`
}

// path: "hours.<day>.open" of the edited schedule, or "demand.<i>.end"
function planSetTime(input, path) {
  let v = input.value.trim()
  // "9", "930", "9:30" → HH:MM
  const m = v.match(/^(\d{1,2})(?::?(\d{2}))?$/)
  if (m) v = `${m[1].padStart(2, '0')}:${m[2] || '00'}`
  input.value = v
  const [list, idx, field] = path.split('.')
  ;(list === 'hours' ? planHours() : _planDraft[list])[idx][field] = v
  planRefresh()
}

function _defaultPlanHours() {
  const h = {}
  for (let i = 0; i < 7; i++) h[i] = i === 6 ? null : { open: '09:00', close: '21:00' }
  return h
}

// ── Read-only visuals ──
// They are refreshed in place after each edit. Re-rendering the inputs on change
// would steal the focus and swallow the click that caused the change.

function planRefresh() {
  document.querySelectorAll('#planningModal [data-vis]').forEach((el) => {
    const [kind, arg] = el.dataset.vis.split(':')
    el.innerHTML = PLAN_VISUALS[kind](Number(arg))
  })
  document.querySelectorAll('#planningModal input.plan-time[type="text"]').forEach((el) => {
    el.classList.toggle('plan-invalid', !!el.value && !isValidTime24h(el.value))
  })
  const count = (n) => (n ? ` <span class="plan-count">${n}</span>` : '')
  document.getElementById('planTab-hours').innerHTML = 'Ωράριο' + count(_planDraft.periods.length)
  document.getElementById('planTab-demand').innerHTML = 'Στελέχωση' + count(_demRanges.length - 1)
  document.getElementById('planTab-sundays').innerHTML = 'Κυριακές' + count(_planDraft.specialSundays.length)
}

const PLAN_VISUALS = {
  scale: () => planScaleHtml(),
  dayBar: (i) => {
    const h = planHours()?.[i]
    return h ? planBarHtml([{ start: h.open, end: h.close }], 'open') : '<div class="plan-bar plan-bar-closed">κλειστά</div>'
  },
  dayDur: (i) => {
    const h = planHours()?.[i]
    return h && _validRange({ start: h.open, end: h.close }) ? planDuration([{ start: h.open, end: h.close }]) : ''
  },
  schedule: (i) => {
    const p = _planDraft.periods[i]
    const total = planDuration(
      Object.values(p ? p.hours : _planDraft.hours)
        .filter(Boolean)
        .map((h) => ({ start: h.open, end: h.close })),
    )
    return `<b>${p ? escHtml(p.name.trim() || 'Περίοδος χωρίς όνομα') : 'Κανονικό ωράριο'}</b>
      <span class="plan-dates">${p ? `${planDate(p.from)} – ${planDate(p.to)}` : 'όλο τον χρόνο'}</span>
      <span>${planHoursSummary(p ? p.hours : _planDraft.hours)}</span>
      <span class="hint">${total} την εβδομάδα</span>`
  },
  demRange: (i) => {
    const r = _demRanges[i]
    const zones = _planDraft.demand.filter((z) => _demKey(z) === _demKey(r))
    const people = zones.reduce((n, z) => Math.max(n, Number(z.min) || 0), 0)
    const when = r.from || r.to ? `${r.from ? `από ${planDate(r.from)}` : ''} ${r.to ? `έως ${planDate(r.to)}` : ''}` : 'όλο τον χρόνο'
    return `<b>${i ? 'Περίοδος' : 'Μόνιμα'}</b><span class="plan-dates">${when}</span><span class="hint">${people ? `έως ${people} ${people === 1 ? 'άτομο' : 'άτομα'}` : 'κενό'}</span>`
  },
  heat: () => planHeatHtml(),
  sunBar: (i) => planBarHtml([{ start: _planDraft.specialSundays[i].open, end: _planDraft.specialSundays[i].close }], 'sunday'),
  sunInfo: (i) => {
    const x = _planDraft.specialSundays[i]
    const ok = _validRange({ start: x.open, end: x.close })
    const n = data.employees.filter((e) => isWorkingType(data.shifts[`${e.vat}_${x.date}`])).length
    return `<b class="plan-big">${planDate(x.date)} · ${ok ? shortRange(x.open, x.close) : '—'}</b>
      ${Number(x.min) ? `<span class="plan-badge plan-badge-people">${Number(x.min)} ${Number(x.min) === 1 ? 'άτομο' : 'άτομα'} ελάχιστο</span>` : ''}
      <span class="plan-dates">${x.staff === 'min' ? 'μόνο όσοι χρειάζονται' : 'όλοι οι διαθέσιμοι'}</span>
      <span class="hint">${n ? `${n} στο πρόγραμμα` : 'χωρίς πρόγραμμα'}</span>
      ${_isSunday(x.date) ? '' : '<span class="plan-warn">⚠ δεν είναι Κυριακή</span>'}`
  },
  sunYears: () => {
    const years = {}
    _planDraft.specialSundays.forEach((x) => (years[x.date.slice(0, 4)] = (years[x.date.slice(0, 4)] || 0) + 1))
    return Object.keys(years).sort().map((y) => `<span class="plan-badge plan-badge-people">${escHtml(y)}: ${years[y]}</span>`).join(' ')
  },
}

function _vis(kind, arg = -1, cls = '') {
  return `<div class="${cls}" data-vis="${kind}:${arg}"></div>`
}

function planDate(d) {
  return _validDate(d) ? `${Number(d.slice(8))}/${Number(d.slice(5, 7))}/${d.slice(0, 4)}` : '—'
}

function planDuration(parts) {
  const min = parts.filter(_validRange).reduce((n, p) => n + _rangeMinutes(p.start, p.end).end - toMinutes(p.start), 0)
  return planHoursText(min)
}

// [0,1,2,3,5] → "Δε–Πε, Σα"
function planDayList(days) {
  const out = []
  ;[...days]
    .sort((a, b) => a - b)
    .forEach((d) => {
      const last = out[out.length - 1]
      if (last && last[1] === d - 1) last[1] = d
      else out.push([d, d])
    })
  return out
    .map(([a, b]) => (a === b ? DAY_ABBREV[a] : b === a + 1 ? `${DAY_ABBREV[a]}, ${DAY_ABBREV[b]}` : `${DAY_ABBREV[a]}–${DAY_ABBREV[b]}`))
    .join(', ')
}

// Days with the same hours together: "Δε–Πα 9–21 · Σα 9–18 · Κυ κλειστά"
function planHoursSummary(hours) {
  const groups = new Map()
  for (let d = 0; d < 7; d++) {
    const h = hours[d]
    const text = h ? escHtml(shortRange(h.open, h.close)) : 'κλειστά'
    groups.set(text, [...(groups.get(text) || []), d])
  }
  return [...groups].map(([text, days]) => `${planDayList(days)} ${text}`).join(' · ')
}

// One axis for all tabs, wide enough for everything that is drawn
function planAxis() {
  const all = []
  const add = (start, end) => _validRange({ start, end }) && all.push(_rangeMinutes(start, end))
  ;[_planDraft.hours, ..._planDraft.periods.map((p) => p.hours)].forEach((hours) =>
    Object.values(hours || {}).forEach((h) => h && add(h.open, h.close)),
  )
  _planDraft.demand.forEach((r) => add(r.start, r.end))
  _planDraft.specialSundays.forEach((x) => add(x.open, x.close))
  if (!all.length) return { start: 0, end: DAY_MIN }
  return {
    start: Math.floor(Math.min(...all.map((r) => r.start)) / 60) * 60,
    end: Math.ceil(Math.max(...all.map((r) => r.end)) / 60) * 60,
  }
}

function planScaleHtml() {
  const a = planAxis()
  const step = a.end - a.start > 14 * 60 ? 180 : 120
  let html = ''
  for (let m = a.start; m <= a.end; m += step) {
    const left = ((m - a.start) / (a.end - a.start)) * 100
    html += `<span style="left:${left}%${left > 97 ? ';transform:translateX(-100%)' : left < 3 ? ';transform:none' : ''}">${m === DAY_MIN ? '24' : shortTime(_hhmm(m))}</span>`
  }
  return `<div class="plan-scale">${html}</div>`
}

function planBarHtml(parts, cls) {
  const a = planAxis()
  const segs = parts
    .filter(_validRange)
    .map((p) => {
      const r = _rangeMinutes(p.start, p.end)
      return `<div class="plan-seg plan-seg-${cls}" style="${_segStyle(segGeom(r.start, r.end, a))}"><span>${shortRange(p.start, p.end)}</span></div>`
    })
    .join('')
  return `<div class="plan-bar" style="--hour:${(6000 / (a.end - a.start)).toFixed(4)}%">${segs}</div>`
}

// People required per weekday and step (worst quarter), only the zones of the range (none =
// the permanent ones). null = closed at that time
function planWeekDemand(d, axis, step = 60, range = {}) {
  const hours = _demHours(d, range)
  return [0, 1, 2, 3, 4, 5, 6].map((day) => {
    const open = _demOpen(hours, day)
    const cells = []
    for (let m = axis.start; m < axis.end; m += step) {
      const from = open ? Math.max(m, open.start) : m
      const to = open ? Math.min(m + step, open.end) : m + step
      if ((d.hours && !open) || from >= to) {
        cells.push(null)
        continue
      }
      let need = 0
      d.demand.forEach((r) => {
        if (_demKey(r) !== _demKey(range) || !r.days.includes(day) || !_validRange(r)) return
        const z = _rangeMinutes(r.start, r.end)
        // Zones written with after-midnight times belong to the late part of the day
        for (const off of open ? [0, DAY_MIN] : [0])
          if (z.start + off < to && z.end + off > from) need = Math.max(need, Number(r.min) || 0)
      })
      cells.push(need)
    }
    return cells
  })
}

// ── Staffing grid ──
// One grid for the permanent zones and one per period. Cells are selected by dragging (or
// with the arrows) and get a number of people; editDemand() turns them into zones.

let _demRanges = [{ from: '', to: '' }] // [0] = permanent
let _demRange = 0
let _demStep = 60
let _demSel = null // {d0, c0, d1, c1}: from the first cell to the last one, any direction
let _demTyped = { text: '', at: 0 }

function _demKey(r) {
  return `${r?.from || ''}|${r?.to || ''}`
}

function _demInit() {
  const keys = new Set(_planDraft.demand.map(_demKey))
  keys.delete('|')
  _demRanges = [{ from: '', to: '' }, ...[...keys].sort().map((k) => ({ from: k.split('|')[0], to: k.split('|')[1] }))]
  _demRange = 0
  _demSel = null
  // Fine enough for what is already there
  const off = (n) =>
    _planDraft.demand.some((r) => _validRange(r) && (toMinutes(r.start) % n || toMinutes(r.end) % n))
  _demStep = off(30) ? 15 : off(60) ? 30 : 60
}

// Opening hours that apply to the zones of a range
function _demHours(d, range) {
  const p = range?.from && (d.periods || []).find((x) => range.from >= x.from && range.from <= x.to)
  return p ? p.hours : d.hours
}

function _demOpen(hours, day) {
  const h = hours?.[day]
  return h && _validRange({ start: h.open, end: h.close }) ? _rangeMinutes(h.open, h.close) : null
}

function planHeatHtml() {
  const axis = planAxis()
  const range = _demRanges[_demRange]
  const rows = planWeekDemand(_planDraft, axis, _demStep, range)
  const under = _demRange ? planWeekDemand(_planDraft, axis, _demStep, { from: '', to: '' }) : null
  const max = Math.max(1, ...rows.flat().map((n) => n || 0))
  const heads = rows[0]
    .map((_, i) => {
      const m = axis.start + i * _demStep
      return `<th data-c="${i}" title="${_hhmm(m)}–${_hhmm(m + _demStep)}">${m % 60 ? '' : shortTime(_hhmm(m))}</th>`
    })
    .join('')
  return `<table class="plan-heat" style="min-width:${34 + rows[0].length * 22}px"><thead><tr><th data-all="1" title="Όλα"></th>${heads}</tr></thead><tbody>${rows
    .map(
      (cells, d) =>
        `<tr><th data-d="${d}" title="${DAYS[d]}">${DAY_ABBREV[d]}</th>${cells
          .map((n, c) => {
            const cls = [n === null ? 'plan-heat-closed' : '', _demInSel(d, c) ? 'plan-heat-sel' : ''].filter(Boolean).join(' ')
            const bg = n ? ` style="background:light-dark(rgba(47,110,168,${(0.15 + (0.45 * n) / max).toFixed(2)}), rgba(143,168,255,${(0.15 + (0.45 * n) / max).toFixed(2)}))"` : ''
            const base = !n && under?.[d][c] ? `<i>${under[d][c]}</i>` : ''
            return `<td data-d="${d}" data-c="${c}" class="${cls}"${bg}>${n || base}</td>`
          })
          .join('')}</tr>`,
    )
    .join('')}</tbody></table>`
}

function _demBox() {
  const s = _demSel
  return s && { d0: Math.min(s.d0, s.d1), d1: Math.max(s.d0, s.d1), c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1) }
}

function _demInSel(d, c) {
  const b = _demBox()
  return !!b && d >= b.d0 && d <= b.d1 && c >= b.c0 && c <= b.c1
}

// The open cells of the selection, cut to the opening hours
function _demCells() {
  const b = _demBox()
  if (!b) return []
  const axis = planAxis()
  const hours = _demHours(_planDraft, _demRanges[_demRange])
  const out = []
  for (let day = b.d0; day <= b.d1; day++)
    for (let c = b.c0; c <= b.c1; c++) {
      const open = _demOpen(hours, day)
      const m = axis.start + c * _demStep
      const start = open ? Math.max(m, open.start) : m
      const end = open ? Math.min(m + _demStep, open.end) : m + _demStep
      // Without hours there is no "late part" of a day: after midnight is the next day's row
      if ((hours && !open) || start >= end || (!open && start >= DAY_MIN)) continue
      out.push({ day, start, end })
    }
  return out
}

// Selection marks and the text above the grid; the cells themselves are not rendered again
function _demMark() {
  const wrap = document.getElementById('demGrid')
  if (!wrap) return
  wrap.querySelectorAll('td').forEach((td) => td.classList.toggle('plan-heat-sel', _demInSel(Number(td.dataset.d), Number(td.dataset.c))))
  const b = _demBox()
  const cells = _demCells()
  const axis = planAxis()
  const text = !b
    ? 'Επιλέξτε ώρες στον πίνακα'
    : `${planDayList(Array.from({ length: b.d1 - b.d0 + 1 }, (_, i) => b.d0 + i))} · ${shortRange(_hhmm(axis.start + b.c0 * _demStep), _hhmm(axis.start + (b.c1 + 1) * _demStep))}${cells.length ? '' : ' (κλειστά)'}`
  document.getElementById('demSelText').textContent = text
  document.querySelectorAll('#planPanel-demand .dem-set').forEach((x) => (x.disabled = !cells.length))
}

function planDemandSet(people) {
  const cells = _demCells()
  if (!cells.length) return
  const range = _demRanges[_demRange]
  const hours = _demHours(_planDraft, range)
  _planDraft.demand = editDemand(_planDraft.demand, cells, people, (d) => _demOpen(hours, d), range.from || '', range.to || '')
  planRefresh()
  _demMark()
}

function planDemandAdd(n) {
  planDemandSet((now) => now + n)
}

function planDemandStep(v) {
  _demStep = Number(v)
  _demSel = null
  planRefresh()
  _demMark()
}

// Cell, day name, hour or corner under the pointer → {d0, c0, d1, c1}
function _demTarget(el) {
  const x = el?.closest?.('#demGrid td, #demGrid th')
  if (!x) return null
  const last = Math.ceil((planAxis().end - planAxis().start) / _demStep) - 1
  const d = x.dataset.d === undefined ? null : Number(x.dataset.d)
  const c = x.dataset.c === undefined ? null : Number(x.dataset.c)
  return { d0: d ?? 0, d1: d ?? 6, c0: c ?? 0, c1: c ?? last }
}

function _demPointerDown(e) {
  const t = _demTarget(e.target)
  if (!t || e.button) return
  e.preventDefault()
  document.getElementById('demGrid').focus({ preventScroll: true })
  _demTyped.text = ''
  _demSel = e.shiftKey && _demSel ? { ..._demSel, d1: t.d1, c1: t.c1 } : t
  const first = { ..._demSel }
  _demMark()
  const move = (ev) => {
    const to = _demTarget(document.elementFromPoint(ev.clientX, ev.clientY))
    if (!to) return
    // Far corner of both, so that whole days and whole hours can be dragged too
    _demSel = {
      d0: first.d0,
      c0: first.c0,
      d1: to.d0 < first.d0 ? to.d0 : Math.max(first.d0, to.d1),
      c1: to.c0 < first.c0 ? to.c0 : Math.max(first.c0, to.c1),
    }
    _demMark()
  }
  const up = () => {
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerup', up)
    document.removeEventListener('pointercancel', up)
  }
  document.addEventListener('pointermove', move)
  document.addEventListener('pointerup', up)
  document.addEventListener('pointercancel', up)
}

function _demKeyDown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]
  if (move) {
    const last = Math.ceil((planAxis().end - planAxis().start) / _demStep) - 1
    const s = _demSel || { d0: 0, c0: 0, d1: 0 - move[0], c1: 0 - move[1] }
    const d = Math.max(0, Math.min(6, s.d1 + move[0]))
    const c = Math.max(0, Math.min(last, s.c1 + move[1]))
    _demSel = e.shiftKey ? { ...s, d1: d, c1: c } : { d0: d, c0: c, d1: d, c1: c }
    _demTyped.text = ''
    _demMark()
  } else if (/^[0-9]$/.test(e.key)) {
    // Digits typed quickly make one number
    const now = Date.now()
    _demTyped = { text: now - _demTyped.at < 900 ? _demTyped.text + e.key : e.key, at: now }
    const n = Number(_demTyped.text)
    planDemandSet(() => n)
  } else if (e.key === 'Delete' || e.key === 'Backspace') planDemandSet(() => 0)
  else if (e.key === '+') planDemandAdd(1)
  else if (e.key === '-') planDemandAdd(-1)
  else return
  e.preventDefault()
}

// ── Hours ──

function planToggleRotating(day, on) {
  const rest = (_planDraft.rotatingRest || []).filter((d) => d !== day)
  _planDraft.rotatingRest = on ? [...rest, day] : rest
}

function renderPlanHours() {
  const el = document.getElementById('planPanel-hours')
  const d = _planDraft
  let html = `<div class="plan-options"><label><input type="checkbox" ${d.hours ? 'checked' : ''} onchange="planToggleHours(this.checked)"> Έλεγχος ωραρίου λειτουργίας</label>`
  if (!d.hours) {
    el.innerHTML =
      html +
      '</div><p class="plan-empty">Χωρίς ωράριο δεν γίνεται έλεγχος και δεν λειτουργεί το αυτόματο πρόγραμμα.</p>'
    planRefresh()
    return
  }
  html += `<label><input type="checkbox" ${d.closedOnHolidays ? 'checked' : ''} onchange="_planDraft.closedOnHolidays=this.checked"> Κλειστά στις αργίες</label></div>
    <div class="plan-options" role="group" aria-label="Ημέρες κυλιόμενου ρεπό"><span>Ημέρες κυλιόμενου ρεπό:</span>
      ${[0, 1, 2, 3, 4, 5].map((i) => `<label><input type="checkbox" ${d.rotatingRest?.includes(i) ? 'checked' : ''} onchange="planToggleRotating(${i},this.checked)"> ${DAY_ABBREV[i]}</label>`).join('')}
    </div>
    <p class="hint" style="margin-bottom:10px">Εκτός από την Κυριακή. Κάθε εβδομάδα το ρεπό πάει στην επόμενη επιλεγμένη ημέρα. Καμία = το αυτόματο πρόγραμμα το βάζει όπου βολεύει.</p>
    <div class="plan-schedules">
      ${[-1, ...d.periods.keys()]
        .map(
          (i) =>
            `<button type="button" class="plan-schedule${i === _planPeriod ? ' active' : ''}" aria-pressed="${i === _planPeriod}" onclick="_planPeriod=${i};renderPlanHours()">${_vis('schedule', i, 'plan-schedule-text')}</button>`,
        )
        .join('')}
      <button type="button" class="plan-schedule plan-add" onclick="planAddPeriod()">+ Περίοδος με άλλο ωράριο</button>
    </div>`
  const p = d.periods[_planPeriod]
  html += '<div class="plan-card">'
  if (p) {
    html += `<div class="plan-fields">
      <label class="plan-grow">Όνομα<input type="text" id="planPeriodName" maxlength="40" placeholder="π.χ. Θερινό, Χριστούγεννα" value="${escHtml(p.name)}" oninput="_planDraft.periods[_planPeriod].name=this.value;planRefresh()"></label>
      <label>Από<input type="date" value="${escHtml(p.from)}" onchange="_planDraft.periods[_planPeriod].from=this.value;planRefresh()"></label>
      <label>Έως<input type="date" value="${escHtml(p.to)}" onchange="_planDraft.periods[_planPeriod].to=this.value;planRefresh()"></label>
      <button type="button" class="btn-danger btn-sm" onclick="_planDraft.periods.splice(_planPeriod,1);_planPeriod=-1;renderPlanHours()">🗑 Διαγραφή</button>
    </div><p class="hint">Περίοδος μίας ημέρας ισχύει και σε αργία (π.χ. ανοιχτά εκτάκτως).</p>`
  }
  html += `<div class="plan-days"><div></div><div></div>${_vis('scale')}<div></div>`
  const hours = planHours()
  DAYS.forEach((day, i) => {
    const h = hours[i]
    html += `<label class="plan-dayname${h ? '' : ' plan-off'}"><input type="checkbox" ${h ? 'checked' : ''} onchange="planToggleDay(${i},this.checked)"> ${day}</label>
      <div class="plan-times">${h ? `${_timeInput(h.open, `hours.${i}.open`, `${day} άνοιγμα`)} – ${_timeInput(h.close, `hours.${i}.close`, `${day} κλείσιμο`)}` : ''}</div>
      ${_vis('dayBar', i)}${_vis('dayDur', i, 'plan-dur')}`
  })
  el.innerHTML = html + '</div></div>'
  planRefresh()
}

function planHours() {
  const p = _planDraft.periods[_planPeriod]
  return p ? p.hours : _planDraft.hours
}

function planToggleHours(on) {
  if (on) _planDraft.hours = _defaultPlanHours()
  else delete _planDraft.hours
  _planPeriod = -1
  renderPlanHours()
}

function planToggleDay(i, on) {
  // Opening a day: same hours as another open day, most often what is wanted
  const other = Object.values(planHours()).find(Boolean) || { open: '09:00', close: '21:00' }
  planHours()[i] = on ? { ...other } : null
  renderPlanHours()
}

function planAddPeriod() {
  const today = formatDate(viewStart || new Date())
  _planDraft.periods.push({
    name: '',
    from: today,
    to: plusDaysISO(today, 6),
    hours: JSON.parse(JSON.stringify(_planDraft.hours)),
  })
  _planPeriod = _planDraft.periods.length - 1
  renderPlanHours()
  document.getElementById('planPeriodName').focus()
}

function planFocusLast(panelId) {
  const card = document.querySelector(`#${panelId} .plan-card:last-of-type`)
  card?.scrollIntoView({ block: 'nearest' })
  card?.querySelector('input')?.focus({ preventScroll: true })
}

// ── Staffing ──

function renderPlanDemand() {
  const range = _demRanges[_demRange]
  document.getElementById('planPanel-demand').innerHTML = `
    <div class="plan-schedules">
      ${_demRanges.map((_, i) => `<button type="button" class="plan-schedule${i === _demRange ? ' active' : ''}" aria-pressed="${i === _demRange}" onclick="planDemandRange(${i})">${_vis('demRange', i, 'plan-schedule-text')}</button>`).join('')}
      <button type="button" class="plan-schedule plan-add" onclick="planAddDemandRange()">+ Περίοδος με περισσότερα άτομα</button>
    </div>
    ${
      _demRange
        ? `<div class="plan-fields">
      <label>Από<input type="date" value="${escHtml(range.from)}" onchange="planDemandDates('from',this)"></label>
      <label>Έως<input type="date" value="${escHtml(range.to)}" onchange="planDemandDates('to',this)"></label>
      <button type="button" class="btn-danger btn-sm" onclick="planDeleteDemandRange()">🗑 Διαγραφή</button>
    </div>`
        : ''
    }
    <div class="dem-bar">
      <b id="demSelText" aria-live="polite"></b>
      <span class="dem-buttons">
        ${[0, 1, 2, 3, 4, 5, 6].map((n) => `<button type="button" class="plan-chip dem-set" aria-label="${n} άτομα" onclick="planDemandSet(() => ${n})">${n}</button>`).join('')}
        <button type="button" class="plan-chip dem-set" aria-label="Ένα λιγότερο" onclick="planDemandAdd(-1)">−</button>
        <button type="button" class="plan-chip dem-set" aria-label="Ένα περισσότερο" onclick="planDemandAdd(1)">+</button>
      </span>
      <label class="dem-step">Ανά <select onchange="planDemandStep(this.value)">${[[60, '1 ώρα'], [30, '30΄'], [15, '15΄']].map(([v, t]) => `<option value="${v}" ${v === _demStep ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    </div>
    <div id="demGrid" tabindex="0" role="group" aria-label="Πίνακας στελέχωσης: βέλη για επιλογή, αριθμός για άτομα" onpointerdown="_demPointerDown(event)" onkeydown="_demKeyDown(event)">${_vis('heat')}</div>
    <p class="hint">Σύρετε πάνω στις ώρες και διαλέξτε ή πληκτρολογήστε πόσα άτομα χρειάζονται. Κλικ σε ημέρα ή ώρα = όλη η γραμμή ή η στήλη. Delete = κανένας. Γκρι = κλειστά.
      ${_demRange ? 'Με αχνό, τα μόνιμα: ισχύει ο μεγαλύτερος αριθμός.' : ''} Η τηλεργασία δεν μετράει.</p>`
  planRefresh()
  _demMark()
}

function planDemandRange(i) {
  _demRange = i
  _demSel = null
  renderPlanDemand()
}

function planAddDemandRange() {
  let from = formatDate(getMonday(viewStart || new Date()))
  while (_demRanges.some((r) => r.from === from)) from = plusDaysISO(from, 7)
  _demRanges.push({ from, to: plusDaysISO(from, 6) })
  planDemandRange(_demRanges.length - 1)
}

function planDemandDates(field, input) {
  const range = _demRanges[_demRange]
  const next = { ...range, [field]: input.value }
  // Without dates it would become the permanent one
  if ((!next.from && !next.to) || _demRanges.some((r) => r !== range && _demKey(r) === _demKey(next))) {
    input.value = range[field]
    alert('Χρειάζεται τουλάχιστον μία ημερομηνία, διαφορετική από τις άλλες περιόδους.')
    return
  }
  _planDraft.demand.filter((z) => _demKey(z) === _demKey(range)).forEach((z) => Object.assign(z, next))
  Object.assign(range, next)
  planRefresh()
  _demMark()
}

function planDeleteDemandRange() {
  const key = _demKey(_demRanges[_demRange])
  _planDraft.demand = _planDraft.demand.filter((z) => _demKey(z) !== key)
  _demRanges.splice(_demRange, 1)
  planDemandRange(0)
}

// ── Special Sundays ──

function renderPlanSundays() {
  const today = formatDate(new Date())
  const list = _planDraft.specialSundays
    .map(
      (x, i) => `<div class="plan-card${x.date < today ? ' plan-past' : ''}">
        <div class="plan-info">${_vis('sunInfo', i, 'plan-info-text')}
          <button type="button" class="btn-danger btn-sm" aria-label="Διαγραφή Κυριακής" onclick="_planDraft.specialSundays.splice(${i},1);renderPlanSundays()">🗑</button></div>
        ${_vis('sunBar', i)}
        <div class="plan-fields">
          <label>Κυριακή<input type="date" value="${escHtml(x.date)}" onchange="_planDraft.specialSundays[${i}].date=this.value;planRefresh()"></label>
          <div class="plan-field">Ώρες<div class="plan-times">${_timeInput(x.open, `specialSundays.${i}.open`, 'Άνοιγμα')} – ${_timeInput(x.close, `specialSundays.${i}.close`, 'Κλείσιμο')}</div></div>
          <label>Ποιοι εργάζονται<select onchange="planSundayStaff(${i},this.value)"><option value="all">Όλοι οι διαθέσιμοι</option><option value="min" ${x.staff === 'min' ? 'selected' : ''}>Μόνο όσοι χρειάζονται</option></select></label>
          <label>Ελάχιστα άτομα<input type="number" class="plan-time" min="0" max="200" value="${Number(x.min)}" oninput="_planDraft.specialSundays[${i}].min=Number(this.value);planRefresh()"></label>
        </div></div>`,
    )
    .join('')
  document.getElementById('planPanel-sundays').innerHTML = `
    <div class="plan-note">Η εργασία σε αυτές τις Κυριακές είναι ανεξάρτητη από τις άλλες ημέρες της εβδομάδας.
      <b>Έως 5 ώρες:</b> καμία συνέπεια. <b>Πάνω από 5 ώρες:</b> ένα επιπλέον ρεπό την επόμενη εβδομάδα.<br>Το αυτόματο βάζει βάρδιες έως 5 ωρών σε όλους τους διαθέσιμους, μοιρασμένους στις ώρες λειτουργίας.</div>
    ${list ? `${_vis('sunYears')}${_vis('scale', -1, 'plan-scale-list')}${list}` : '<p class="plan-empty">Δεν έχουν οριστεί Κυριακές λειτουργίας.</p>'}
    <button type="button" class="plan-add plan-add-wide" onclick="planAddSunday()">+ Κυριακή λειτουργίας</button>
    ${_planDraft.hours ? '' : '<p class="plan-warn">Για να φαίνονται οι ώρες στο πρόγραμμα χρειάζεται και ωράριο λειτουργίας.</p>'}`
  planRefresh()
}

function planSundayStaff(i, v) {
  const x = _planDraft.specialSundays[i]
  if (v === 'min') x.staff = 'min'
  else delete x.staff
  planRefresh()
}

function planAddSunday() {
  // First free Sunday after the last one listed, or from the shown week on
  const all = _planDraft.specialSundays
  const last = all.map((x) => x.date).sort().pop()
  let date = last && _isSunday(last) ? plusDaysISO(last, 7) : plusDaysISO(formatDate(getMonday(viewStart || new Date())), 6)
  while (all.some((x) => x.date === date)) date = plusDaysISO(date, 7)
  const prev = all[all.length - 1]
  all.push({ date, open: prev?.open || '11:00', close: prev?.close || '20:00', min: prev?.min ?? 1, ...(prev?.staff ? { staff: prev.staff } : {}) })
  renderPlanSundays()
  planFocusLast('planPanel-sundays')
}

// Returns an error text or '' (normalizePlanning silently drops bad rows, so say it first)
function planDraftError(d) {
  const badHours = (h) => Object.values(h).some((x) => x && (!isValidTime24h(x.open) || !isValidTime24h(x.close)))
  if (d.hours && badHours(d.hours)) return 'Μη έγκυρη ώρα στο κανονικό ωράριο (μορφή ΩΩ:ΛΛ).'
  for (const p of d.periods) {
    if (!_validDate(p.from) || !_validDate(p.to) || p.from > p.to)
      return `Περίοδος «${p.name}»: μη έγκυρες ημερομηνίες.`
    if (badHours(p.hours)) return `Περίοδος «${p.name}»: μη έγκυρη ώρα.`
    if (d.periods.some((o) => o !== p && p.from <= o.to && o.from <= p.to))
      return `Η περίοδος «${p.name}» επικαλύπτεται με άλλη.`
  }
  for (const x of d.specialSundays || []) {
    if (!_isSunday(x.date)) return `Η ημερομηνία ${planDate(x.date)} δεν είναι Κυριακή.`
    if (!_validRange({ start: x.open, end: x.close })) return `Κυριακή ${planDate(x.date)}: μη έγκυρες ώρες.`
    if (d.specialSundays.some((o) => o !== x && o.date === x.date)) return `Η Κυριακή ${planDate(x.date)} υπάρχει δύο φορές.`
  }
  for (const r of d.demand) {
    if (!r.days.length || !_validRange(r) || !(Number(r.min) >= 1))
      return 'Κάθε ζώνη χρειάζεται μέρες, έγκυρες ώρες και τουλάχιστον 1 άτομο.'
    if (r.from && r.to && r.from > r.to) return 'Ζώνη στελέχωσης: μη έγκυρες ημερομηνίες.'
  }
  return ''
}

function savePlanning() {
  const err = planDraftError(_planDraft)
  if (err) {
    alert(err)
    return
  }
  data.planning = normalizePlanning(_planDraft)
  saveData()
  closeModal('planningModal')
  renderAll()
}

// ─── Employee modal fields ────────────────────────────────────────────────

function fillEmployeePlanningFields(emp) {
  const rest = emp?.restDays || [5, 6]
  document.getElementById('employeeRestDays').innerHTML = DAY_ABBREV.map(
    (a, i) =>
      `<label class="checkbox-item"><input type="checkbox" id="empRest${i}" style="width:auto" ${rest.includes(i) ? 'checked' : ''}> ${a}</label>`,
  ).join('')
  document.getElementById('employeeOpenSundays').checked = !emp?.noOpenSundays
  document.getElementById('employeeLeftOn').value = emp?.leftOn || ''
  document.getElementById('employeeCoverGroup').value = emp?.coverGroup || ''
  document.getElementById('coverGroupNames').innerHTML = [...new Set(data.employees.map((e) => e.coverGroup).filter(Boolean))]
    .map((g) => `<option value="${escHtml(g)}"></option>`)
    .join('')
  document.getElementById('employeeRotateFrom').value = emp?.rotateFrom || ''
  showDailyMinutes()
  document.getElementById('employeeAvailability').innerHTML = DAYS.map((day, i) => {
    const a = emp?.availability?.[i]
    return `<div class="plan-row"><label class="plan-day"><input type="checkbox" id="empAv${i}" style="width:auto" ${a === null ? '' : 'checked'}> ${day}</label>
      <input type="text" class="plan-time" id="empAvS${i}" maxlength="5" placeholder="HH:MM" aria-label="${day} από" value="${a?.start || ''}"> –
      <input type="text" class="plan-time" id="empAvE${i}" maxlength="5" placeholder="HH:MM" aria-label="${day} έως" value="${a?.end || ''}"></div>`
  }).join('')
}

// Returns {error} or {fields} ready to be merged into an employee
function readEmployeePlanningFields(weekWorkingDays) {
  const val = (id) => document.getElementById(id).value.trim()
  const on = (id) => document.getElementById(id).checked
  const raw = {}
  raw.restDays = [0, 1, 2, 3, 4, 5, 6].filter((i) => on(`empRest${i}`))
  if (raw.restDays.join() === '5,6') delete raw.restDays // the default, as before
  else if (raw.restDays.length + weekWorkingDays > 7)
    return { error: 'Τα σταθερά ρεπό δεν αφήνουν αρκετές ημέρες για τις μέρες εργασίας.' }
  raw.noOpenSundays = !on('employeeOpenSundays')
  raw.leftOn = val('employeeLeftOn')
  raw.coverGroup = val('employeeCoverGroup')
  raw.rotateFrom = val('employeeRotateFrom')
  raw.availability = {}
  for (let i = 0; i < 7; i++) {
    const start = val(`empAvS${i}`)
    const end = val(`empAvE${i}`)
    if (!on(`empAv${i}`)) raw.availability[i] = null
    else if (start || end) {
      if (!_validRange({ start, end })) return { error: `Διαθεσιμότητα ${DAYS[i]}: μη έγκυρες ώρες.` }
      raw.availability[i] = { start, end }
    }
  }
  return { fields: employeePlanningFields(raw) }
}

function applyEmployeePlanningFields(emp, fields) {
  delete emp.restDays
  delete emp.availability
  delete emp.noOpenSundays
  delete emp.leftOn
  delete emp.rotateFrom
  delete emp.coverGroup
  Object.assign(emp, fields)
}

function showDailyMinutes() {
  const num = (id) => Number(document.getElementById(id).value)
  const weekWorkingHours = num('employeeWeekHours')
  const weekWorkingDays = num('employeeWeekDays')
  let text = ''
  if (weekWorkingHours > 0 && weekWorkingDays >= 1 && weekWorkingDays <= 7) {
    const runs = []
    dailyMinutes({ weekWorkingHours, weekWorkingDays }).forEach((m) => {
      const last = runs[runs.length - 1]
      if (last?.m === m) last.n++
      else runs.push({ m, n: 1 })
    })
    text = `Αυτόματο πρόγραμμα: ${runs.map((r) => `${r.n} × ${planHoursText(r.m)}`).join(' + ')}`
  }
  document.getElementById('employeeDaily').textContent = text
}

// ─── Generator preview ────────────────────────────────────────────────────

function openGeneratorModal() {
  if (!data.planning?.hours) {
    alert('Ορίστε πρώτα το ωράριο λειτουργίας.')
    openPlanningModal()
    return
  }
  if (!data.employees.length) {
    alert('Δεν υπάρχουν εργαζόμενοι.')
    return
  }
  document.getElementById('genReplaceShifts').checked = false
  document.getElementById('genReplaceRest').checked = false
  document.getElementById('genWeeks').value = '1'
  const monday = formatDate(getMonday(new Date(currentWeekStart)))
  document.getElementById('genFrom').innerHTML = DAYS.map((name, d) => `<option value="${plusDaysISO(monday, d)}">${name} ${formatDisplayDate(parseISODateLocal(plusDaysISO(monday, d)))}</option>`).join('')
  document.getElementById('genFrom').value = continueFrom(currentWeekStart)
  runGenerator()
  document.getElementById('generatorModal').classList.add('active')
}

// The first week at once, the rest one by one so that the progress can be seen.
// A newer run makes the older one stop.
let _genRun = 0
async function runGenerator() {
  const run = ++_genRun
  const opts = {
    replaceShifts: document.getElementById('genReplaceShifts').checked,
    replaceRest: document.getElementById('genReplaceRest').checked,
    from: document.getElementById('genFrom').value,
  }
  const weeks = Number(document.getElementById('genWeeks').value) || 1
  const done = [generateNextWeek(currentWeekStart, opts, [])]
  while (done.length < weeks) {
    _generated = null // nothing to apply yet
    document.getElementById('genApplyBtn').disabled = true
    document.getElementById('generatorPreview').innerHTML =
      `<p class="hint" role="status">Υπολογισμός εβδομάδας ${done.length + 1} από ${weeks}…</p><progress max="${weeks}" value="${done.length}"></progress>`
    await new Promise((r) => setTimeout(r, 30))
    if (run !== _genRun) return
    done.push(generateNextWeek(currentWeekStart, opts, done))
  }
  _generated = {
    weeks: done,
    rows: done[0].rows,
    dates: done[0].dates,
    warnings: done.flatMap((r) => r.warnings),
    shifts: Object.assign({}, ...done.map((r) => r.shifts)),
    anchors: Object.assign({}, ...[...done].reverse().map((r) => r.anchors)),
  }
  _renderGenerated()
}

function _generatedWeekHtml({ rows, dates, warnings, shifts }) {
  const cell = (s, vat, ds) => {
    if (!s) return holidayNotRest(vat, ds) ? 'Αργία' : '—'
    const lock = s.locked ? '🔒 ' : ''
    if (!isWorkingType(s)) return lock + (s.type === 'AN' ? 'Ρεπό' : escHtml(s.type))
    return `${lock}${s.start}–${s.end}${s.start2 ? `<br>${s.start2}–${s.end2}` : ''}${s.type === 'ΤΗΛ' ? ' ΤΗΛ' : ''}`
  }
  return `
    <table class="gen-table"><thead><tr><th>Εργαζόμενος</th>${dates
      .map((ds, i) => `<th>${DAY_ABBREV[i]} ${ds.slice(8)}/${ds.slice(5, 7)}</th>`)
      .join('')}<th>Ώρες</th></tr></thead>
    <tbody>${rows
      .map(
        (r) =>
          `<tr><td>${escHtml(employeeLabel(r.emp))}</td>${r.cells
            .map((s, i) => `<td class="${`${r.emp.vat}_${dates[i]}` in shifts ? 'gen-new' : ''}">${cell(s, r.emp.vat, dates[i])}</td>`)
            .join('')}<td>${r.hours}${r.credited ? ` +${r.credited}` : ''} / ${r.contract}<br><span title="Πρωινές, απογευματινές και Σάββατα, μαζί με τις 8 προηγούμενες εβδομάδες">Π ${r.am} · Α ${r.pm} · Σ ${r.sat}</span>${r.sunday ? `<br>Κυρ. ${r.sunday}` : ''}${r.debt ? '<br><span class="sunday-badge sunday-ok">+1 ρεπό</span>' : ''}</td></tr>`,
      )
      .join('')}</tbody></table>
    ${
      warnings.length
        ? `<ul class="gen-warnings">${warnings.map((w) => `<li>${escHtml(w)}</li>`).join('')}</ul>`
        : '<p class="gen-ok">Καλύπτονται όλες οι απαιτήσεις.</p>'
    }`
}

function _renderGenerated() {
  const n = Object.keys(_generated.shifts).length
  document.getElementById('generatorPreview').innerHTML =
    _generated.weeks.map(_generatedWeekHtml).join('<hr class="gen-sep">') +
    `<p class="hint">${n} αλλαγές (με χρώμα). Τίποτα δεν έχει αποθηκευτεί ακόμη.</p>`
  document.getElementById('genApplyBtn').disabled = !n
  document.getElementById('genUndoBtn').style.display = _generatorUndo ? '' : 'none'
}

function applyGenerated() {
  if (!_generated) return
  _generatorUndo = Object.entries(_generated.shifts).map(([key, after]) => ({
    key,
    before: data.shifts[key] || null,
    after,
  }))
  Object.entries(_generated.shifts).forEach(([key, s]) => {
    if (s) data.shifts[key] = s
    else delete data.shifts[key]
  })
  _generatorAnchors = _generated.anchors || {}
  data.employees.forEach((e) => {
    if (_generatorAnchors[e.vat]) e.rotateFrom = _generatorAnchors[e.vat]
  })
  _generated = null
  saveData()
  closeModal('generatorModal')
  renderAll()
}

// Restores only cells that were not edited after the apply
function undoGenerated() {
  if (!_generatorUndo) return
  let skipped = 0
  _generatorUndo.forEach(({ key, before, after }) => {
    if (JSON.stringify(data.shifts[key] || null) !== JSON.stringify(after)) {
      skipped++
      return
    }
    if (before) data.shifts[key] = before
    else delete data.shifts[key]
  })
  data.employees.forEach((e) => {
    if (e.rotateFrom && e.rotateFrom === _generatorAnchors[e.vat]) delete e.rotateFrom
  })
  _generatorAnchors = {}
  _generatorUndo = null
  saveData()
  closeModal('generatorModal')
  renderAll()
  if (skipped) alert(`${skipped} κελιά άλλαξαν μετά την εφαρμογή και έμειναν ως έχουν.`)
}

// ─── Leaves of a month ────────────────────────────────────────────────────

let _leavesMonth = null // first day of the month shown

function openLeaves() {
  const d = viewStart || new Date()
  _leavesMonth = new Date(d.getFullYear(), d.getMonth(), 1)
  renderLeaves()
}

function changeLeavesMonth(delta) {
  _leavesMonth = new Date(_leavesMonth.getFullYear(), _leavesMonth.getMonth() + delta, 1)
  renderLeaves()
}

function renderLeaves() {
  const year = _leavesMonth.getFullYear()
  const month = _leavesMonth.getMonth()
  const dates = Array.from({ length: new Date(year, month + 1, 0).getDate() }, (_, i) => formatDate(new Date(year, month, i + 1)))
  document.getElementById('leavesTitle').textContent = `Άδειες · ${_leavesMonth.toLocaleDateString('el-GR', { month: 'long', year: 'numeric' })}`
  const head = dates
    .map((ds) => `<th title="${DAYS[_dowOf(ds)]}">${Number(ds.slice(8))}<br>${DAY_ABBREV[_dowOf(ds)]}</th>`)
    .join('')
  const rows = visibleEmployees(dates).map((emp) => {
    const sums = {}
    const cells = dates.map((ds) => {
      const s = data.shifts[`${emp.vat}_${ds}`]
      const off = isDateSundayOrHoliday(parseISODateLocal(ds)) || s?.type === 'AN' || isNonWorkingType(s)
      let cls = off ? 'leave-off' : ''
      let text = ''
      let what = ''
      if (isPaidOrUnpaidAbsence(s)) {
        what = absenceLabel(s.type)
        sums[what] = (sums[what] || 0) + 1
        cls = s.type === 'ΑΔΚΑΝ' ? 'leave-annual' : isPaidAbsenceType(s.type) ? 'leave-paid' : 'leave-unpaid'
        text = what.replace(/^Άδεια\s+/, '').slice(0, 1).toUpperCase()
      }
      const label = `${employeeLabel(emp)}, ${_dayMonth(ds)}${what ? `: ${what}` : ''}`
      return `<td class="${cls}"><button type="button" title="${escHtml(label)}" aria-label="${escHtml(label)}" onclick="openShiftModal('${emp.vat}','${ds}')">${escHtml(text)}</button></td>`
    })
    const sum = Object.entries(sums).map(([k, n]) => `${escHtml(k)} <b>${n}</b>`).join('<br>')
    return `<tr><th scope="row">${escHtml(employeeLabel(emp))}</th>${cells.join('')}<td class="leave-sum">${sum}</td></tr>`
  })
  document.getElementById('leavesBody').innerHTML = rows.length
    ? `<table class="leaves"><thead><tr><th>Εργαζόμενος</th>${head}<th>Σύνολο</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
    : '<p class="plan-empty">Δεν υπάρχουν εργαζόμενοι.</p>'
}
