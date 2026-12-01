// grid.js — Bar-style grid renderer for the simplified eSchedule UI
// Uses the visual style of workRestModal (bars scaled opening → closing)
// with the original grid's colour palette.

// ─── View state ───────────────────────────────────────────────────────────
let viewStart = null // leftmost day shown (any day of week)

// ─── Navigation ──────────────────────────────────────────────────────────
function goToday() {
  const days = Math.round((parseISODateLocal(formatDate(getMonday(new Date()))) - parseISODateLocal(formatDate(viewStart))) / 86400000)
  if (days) changeView(days)
}

function changeView(dayDelta) {
  viewStart = new Date(viewStart)
  viewStart.setDate(viewStart.getDate() + dayDelta)
  // Keep currentWeekStart in sync (for functions that need it)
  currentWeekStart = getMonday(new Date(viewStart))
  _ensureRestForView()
  saveData()
  renderGrid()
}

function _ensureRestForView() {
  const firstMonday = getMonday(new Date(viewStart))
  ensureRestShiftsForWeek(firstMonday)
  const lastDay = new Date(viewStart)
  lastDay.setDate(lastDay.getDate() + 6)
  const lastMonday = getMonday(lastDay)
  if (formatDate(firstMonday) !== formatDate(lastMonday)) {
    ensureRestShiftsForWeek(lastMonday)
  }
}

// ─── Per-day holiday helpers ──────────────────────────────────────────────
function getHolidaysForDay(date) {
  const monday = getMonday(new Date(date))
  const weekKey = formatDate(monday)
  if (!data.weekHolidays[weekKey]) {
    data.weekHolidays[weekKey] = autoDetectGreekHolidaysForWeek(monday)
  }
  return data.weekHolidays[weekKey] || []
}

function isDateHoliday(date) {
  const dow = (date.getDay() + 6) % 7
  return getHolidaysForDay(date).includes(dow)
}

function isDateSundayOrHoliday(date) {
  return date.getDay() === 0 || isDateHoliday(date)
}

function getHolidayNameForDate(date) {
  if (typeof getHolidayName === 'function') return getHolidayName(formatDate(date))
  return ''
}

// ─── Main render ─────────────────────────────────────────────────────────
function renderGrid() {
  const table = document.getElementById('scheduleTable')
  if (!table || !viewStart) return

  // Update company name in header
  if (typeof renderCompanyName === 'function') renderCompanyName()

  // Update date range display
  const viewEnd = new Date(viewStart)
  viewEnd.setDate(viewEnd.getDate() + 6)
  const rangeEl = document.getElementById('viewRangeDisplay')
  if (rangeEl) {
    rangeEl.textContent = `${formatDisplayDate(viewStart)} – ${formatDisplayDate(viewEnd)}`
  }

  const weekDates = Array.from({ length: 7 }, (_, i) => plusDaysISO(formatDate(viewStart), i))
  const allEmployees = visibleEmployees(weekDates)

  // ── Header ──
  const axes = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(viewStart)
    d.setDate(d.getDate() + i)
    return dayAxis(formatDate(d))
  })
  // Room for a name at any width (% of the table, which is redrawn on resize)
  const EMP_W = Math.max(14, Math.min(24, ((window.innerWidth < 600 ? 130 : 190) / (table.offsetWidth || 1400)) * 100))
  const cols = dayColumnWidths(axes, 100 - EMP_W)
  let html =
    `<colgroup><col style="width:${EMP_W.toFixed(3)}%">${cols.map((w) => `<col style="width:${w.toFixed(3)}%">`).join('')}</colgroup>` +
    '<thead><tr><th class="emp-col" style="cursor:pointer" onclick="openEmployeeListModal()" title="Διαχείριση εργαζομένων"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true" style="vertical-align:-3px;margin-right:6px"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-4 3-6 6.5-6s5.9 2 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3.2 2.600 3.500 5.500"/></svg>Εργαζόμενοι</th>'
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(viewStart)
    dayDate.setDate(dayDate.getDate() + i)
    const isHoliday = isDateHoliday(dayDate)
    const isSunday = dayDate.getDay() === 0
    const dow = (dayDate.getDay() + 6) % 7
    let thCls = isSunday ? 'sunday-header' : ''
    if (isHoliday) thCls = 'holiday-header'
    const holidayName = isHoliday ? getHolidayNameForDate(dayDate) : ''
    html += `<th class="${thCls}" title="${holidayName || (isHoliday ? '' : 'Κάντε κλικ για timeline')}"
               onclick="openGridDayTimeline('${formatDate(dayDate)}')" style="cursor:pointer">
      <div class="day-abbrev">${DAY_ABBREV[dow]}</div>
      <div class="day-date">${dayDate.getDate()}/${dayDate.getMonth() + 1}</div>
      ${specialSunday(formatDate(dayDate)) ? '<div class="holiday-name-hdr">ανοιχτά</div>' : ''}
      ${holidayName ? `<div class="holiday-name-hdr">${escHtml(holidayName)}</div>` : ''}
      ${
        axes[i].closed
          ? '<div class="day-hours day-hours-closed">κλειστά</div>'
          : `<div class="day-hours"><span>${shortTime(minToStr(axes[i].start))}</span><span>${axes[i].end === 1440 ? '24' : shortTime(minToStr(axes[i].end))}</span></div>`
      }
    </th>`
  }
  html += '</tr></thead><tbody>'

  // ── Employee rows ──
  if (allEmployees.length === 0) {
    html +=
      '<tr><td colspan="8" class="empty-grid">Δεν υπάρχουν εργαζόμενοι.<br>Κάντε κλικ στο «👥 Εργαζόμενος» στην κεφαλίδα για να προσθέσετε.</td></tr>'
  }

  allEmployees.forEach((emp) => {
    const empMonday = getMonday(new Date(viewStart))
    // Special Sunday hours are outside the week's own hours, shown apart
    const empSunday = plusDaysISO(formatDate(empMonday), 6)
    const sundayH = specialSunday(empSunday) ? shiftTotalHours(data.shifts[`${emp.vat}_${empSunday}`]) : 0
    const weekHours = Math.round((calculateWeekHours(emp.vat, empMonday) - sundayH) * 100) / 100
    const targetHours = Number(emp.weekWorkingHours || 40)
    const hoursPercent = targetHours ? Math.min((weekHours / targetHours) * 100, 100) : 0
    const hoursClass = weekHours < targetHours ? 'danger' : weekHours > targetHours ? 'warning' : ''

    html += `<tr class="employee-row">
      <td class="emp-name-cell"
          ${_editMode ? `onclick="openEmployeeModal('${String(emp.vat)}')" style="cursor:pointer" draggable="true"` : ''} tabindex="0" data-emp="${emp.vat}" onkeydown="_empRowKey(event,'${emp.vat}')" title="${_editMode ? 'Κλικ για επεξεργασία, σύρετε πάνω ή κάτω για αλλαγή σειράς (Alt+↑/↓)' : ''}">
        <div class="emp-line">${_avatar(emp, hoursPercent, hoursClass)}<div>
        <div class="emp-name-row">
          <span class="emp-name">${escHtml(employeeLabel(emp))}</span>
          ${_editMode ? `<span class="del-emp" onclick="event.stopPropagation();deleteEmployee('${String(emp.vat)}')" title="Διαγραφή">×</span>` : ''}
        </div>
        ${
          targetHours
            ? `
        <div class="week-stats">${weekHours}h / ${targetHours}h${sundayH ? ` <span title="Κυριακή λειτουργίας">+${sundayH} Κυ</span>` : ''}${sundayDebtBadge(emp.vat, formatDate(empMonday))}${holidayRestBadge(emp.vat, formatDate(empMonday))}</div>
        `
            : ''
        }
        </div></div>
      </td>`

    const runs = absenceRuns(
      axes.map((_, i) => data.shifts[`${emp.vat}_${plusDaysISO(formatDate(viewStart), i)}`]),
      cols,
    )
    for (let i = 0; i < 7; i++) {
      const dayDate = new Date(viewStart)
      dayDate.setDate(dayDate.getDate() + i)
      const dateStr = formatDate(dayDate)
      const shift = data.shifts[`${emp.vat}_${dateStr}`]
      const isHolSun = isDateSundayOrHoliday(dayDate)
      const isGapCell = !shift || shift.type === 'AN'
      const isWorkCell = shift && isWorkingType(shift)
      // Only show gap labels when they are a violation (< 11h legal minimum)
      const gapHoursRaw = isGapCell ? getInterShiftGapHours(emp.vat, dateStr) : null
      const gapHours = gapHoursRaw !== null && gapHoursRaw < 11 ? gapHoursRaw : null
      // Only show prevGapH on work cells when the previous day was also a work day
      // (no adjacent gap cell already showing the same interval)
      let prevGapH = null
      if (isWorkCell) {
        const prevDate = new Date(dayDate)
        prevDate.setDate(prevDate.getDate() - 1)
        const prevShift = data.shifts[`${emp.vat}_${formatDate(prevDate)}`]
        if (prevShift && isWorkingType(prevShift)) {
          const raw = getGapToPrevShift(emp.vat, dateStr, shift.start)
          prevGapH = raw !== null && raw < 11 ? raw : null
        }
      }

      const isSelected = selectedCells.some((c) => c.employeeId === String(emp.vat) && c.dateStr === dateStr)
      const spilloverSegs = _visibleSpillover(getOvernightSpillover(emp.vat, dateStr), dateStr)
      // Detect if this cell's shift crosses midnight (for seamless bar styling)
      const axis = axes[i]
      const isOvernightOut =
        shift &&
        isWorkingType(shift) &&
        (() => {
          const sm = toMinutes(shift.start),
            em = toMinutes(shift.end)
          return axis.end === 1440 && !axis.closed && sm !== null && em !== null && em <= sm && em > 0
        })()
      const overnightCls =
        (isOvernightOut ? ' overnight-out' : '') + (spilloverSegs.length ? ' overnight-in' : '')

      html += `<td class="day-cell${runs[i].prev || runs[i].next ? ' run-cell' : ''}${axis.closed ? ' closed-day' : ''}${isHolSun ? ' holiday-day' : ''}${isSelected ? ' cell-selected' : ''}${overnightCls}"
                   ${axis.closed ? '' : `style="--hour:${((axis.end - axis.start > 900 ? 18000 : 6000) / (axis.end - axis.start)).toFixed(4)}%"`}
                   data-vat="${emp.vat}"
                   data-date="${dateStr}"
                   tabindex="0" onkeydown="if(event.key==='Enter')this.click()"
                   onclick="handleDayCellClick(event,'${String(emp.vat)}','${dateStr}')">
        ${renderShiftBar(shift, isHolSun, gapHours, prevGapH, spilloverSegs, String(emp.vat), dateStr, runs[i])}
        ${sundayNote(emp.vat, dateStr)}
      </td>`
    }
    html += '</tr>'
  })

  html += '</tbody>'
  if (data.employees.length) {
    html += '<tfoot><tr><td class="day-total">Σύνολο</td>'
    for (let i = 0; i < 7; i++) html += _dayTotalsCell(plusDaysISO(formatDate(viewStart), i))
    html += '</tr></tfoot>'
  }
  html += `<caption class="timeline-legend"><span class="timeline-legend-item"><span class="legend-swatch seg-work"></span>Εργασία</span><span class="timeline-legend-item"><span class="legend-swatch seg-tel"></span>Τηλεργασία</span><span class="timeline-legend-item"><span class="legend-swatch seg-holiday"></span>Κυριακή / αργία</span>${timelineLegend()}</caption>`
  table.innerHTML = html
  _moveNarrowLabels(table)
  table.onmousedown = _gridMouseDown
  table.oncontextmenu = openCellMenu
  _initEmployeeRowDrag(table)
}

// Same drag as the day popup. Multi-selection clicks stay clicks.
function _gridMouseDown(e) {
  if (e.button || e.ctrlKey || e.metaKey) return
  if (e.target.closest('.seg-drag')) handleShiftBarMouseDown(e)
}

const _HANDLES = { left: '<div class="drag-handle left" data-handle="left"></div>', right: '<div class="drag-handle right" data-handle="right"></div>' }

// Initials in a ring of hours against the contract
function _avatar(emp, percent, cls) {
  const name = employeeLabel(emp)
  const words = name.split(/\s+/).filter(Boolean)
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  return `<div class="avatar ${cls}" style="--done:${percent.toFixed(1)}" aria-hidden="true"><span>${escHtml(initials)}</span></div>`
}

// ─── Order of employees: drag the name up or down ────────────────────────
function moveEmployee(vat, toIndex) {
  const list = data.employees
  const from = list.findIndex((e) => String(e.vat) === String(vat))
  const to = Math.max(0, Math.min(toIndex, list.length - 1))
  if (from < 0 || from === to) return
  list.splice(to, 0, ...list.splice(from, 1))
  saveData()
  renderAll()
}

function _empRowKey(e, vat) {
  if (!_editMode || e.target !== e.currentTarget) return
  if (e.key === 'Enter') return e.currentTarget.click()
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
  e.preventDefault()
  // Next to the neighbour on screen: employees who left are in the list but not shown
  const shown = [...document.querySelectorAll('#scheduleTable [data-emp]')].map((c) => c.dataset.emp)
  const next = shown[shown.indexOf(vat) + (e.key === 'ArrowUp' ? -1 : 1)]
  if (next) moveEmployee(vat, data.employees.findIndex((x) => String(x.vat) === next))
  document.querySelector(`#scheduleTable [data-emp="${vat}"]`)?.focus()
}

function _initEmployeeRowDrag(table) {
  let vat = null
  let target = null // {row, after}
  const rows = [...table.querySelectorAll('tr.employee-row')]
  const clear = () => rows.forEach((r) => r.classList.remove('row-drop-before', 'row-drop-after', 'row-dragging'))
  table.ondragstart = (e) => {
    const cell = e.target.closest?.('[data-emp]')
    if (!cell) return e.preventDefault()
    vat = cell.dataset.emp
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', '') // Firefox starts no drag without data
    cell.parentElement.classList.add('row-dragging')
  }
  table.ondragover = (e) => {
    if (vat === null) return
    const row = e.target.closest('tr.employee-row')
    if (!row?.querySelector('[data-emp]')) return // header, footer
    e.preventDefault()
    const r = row.getBoundingClientRect()
    target = { row, after: e.clientY > r.top + r.height / 2 }
    rows.forEach((x) => x.classList.remove('row-drop-before', 'row-drop-after'))
    row.classList.add(target.after ? 'row-drop-after' : 'row-drop-before')
  }
  table.ondrop = (e) => {
    if (vat === null || !target || !e.target.closest('tr.employee-row')) return
    e.preventDefault()
    const index = (v) => data.employees.findIndex((x) => String(x.vat) === v)
    const from = index(vat)
    let to = index(target.row.querySelector('[data-emp]').dataset.emp) + (target.after ? 1 : 0)
    if (from < to) to-- // its own row is taken out first
    const moved = vat
    vat = null
    clear()
    moveEmployee(moved, to)
  }
  table.ondragend = () => {
    vat = target = null
    clear()
  }
}

// End of the last part of a shift, in minutes from its own midnight
// (over 1440 when it runs into the next day)
function _lastEndMinutes(s) {
  return s.start2 && s.end2 ? _rangeMinutes(s.start2, s.end2).end : _rangeMinutes(s.start, s.end).end
}

// ─── Inter-shift rest gap ─────────────────────────────────────────────────
// Returns the gap in hours from the previous work shift end to shiftStart on
// dateStr.  Used to annotate the pre-shift area of work-day bars.
function getGapToPrevShift(vat, dateStr, shiftStart) {
  const date = parseISODateLocal(dateStr)
  const [sh, sm] = shiftStart.split(':').map(Number)
  const startMin = sh * 60 + sm // minutes from midnight of dateStr

  for (let i = 1; i <= 14; i++) {
    const d = new Date(date)
    d.setDate(d.getDate() - i)
    const s = data.shifts[`${vat}_${formatDate(d)}`]
    if (s && isWorkingType(s) && s.end) {
      const prevEndMin = -(i * 1440) + _lastEndMinutes(s)
      return Math.round(((startMin - prevEndMin) / 60) * 10) / 10
    }
  }
  return null
}

// Returns total rest hours between the previous work shift end and the next
// work shift start, measured through the given date.  Returns null if either
// side cannot be found within 14 days.
function getInterShiftGapHours(vat, dateStr) {
  const date = parseISODateLocal(dateStr)

  // Minutes relative to midnight of dateStr (negative = before, positive = after)
  let prevEndMin = null
  for (let i = 1; i <= 14; i++) {
    const d = new Date(date)
    d.setDate(d.getDate() - i)
    const s = data.shifts[`${vat}_${formatDate(d)}`]
    if (s && isWorkingType(s) && s.end) {
      prevEndMin = -(i * 1440) + _lastEndMinutes(s)
      break
    }
  }

  let nextStartMin = null
  for (let i = 1; i <= 14; i++) {
    const d = new Date(date)
    d.setDate(d.getDate() + i)
    const s = data.shifts[`${vat}_${formatDate(d)}`]
    if (s && isWorkingType(s) && s.start) {
      const [h, m] = s.start.split(':').map(Number)
      nextStartMin = i * 1440 + h * 60 + m
      break
    }
  }

  if (prevEndMin === null || nextStartMin === null) return null
  const gapH = (nextStartMin - prevEndMin) / 60
  return Math.round(gapH * 10) / 10
}

// ─── Overnight spillover ──────────────────────────────────────────────────
// Returns array of spillover segments from the previous day's shift that
// extend past midnight into dateStr.  Each: { endMinutes, cls, title, originDateStr }
function getOvernightSpillover(vat, dateStr) {
  const date = parseISODateLocal(dateStr)
  const prevDate = new Date(date)
  prevDate.setDate(prevDate.getDate() - 1)
  const prevDateStr = formatDate(prevDate)
  const prevShift = data.shifts[`${vat}_${prevDateStr}`]

  if (!prevShift || !isWorkingType(prevShift)) return []

  const prevIsHolSun = isDateSundayOrHoliday(prevDate)
  const result = []

  const checkSeg = (start, end, type) => {
    const sm = toMinutes(start)
    const em = toMinutes(end)
    if (sm === null || em === null) return
    if (em > sm || em === 0) return // not overnight or ends exactly at midnight
    const cls = prevIsHolSun ? 'seg-holiday' : type === 'ΤΗΛ' ? 'seg-tel' : 'seg-work'
    result.push({
      endMinutes: em,
      cls,
      title: `${start}–${end} (${prevDateStr})`,
      originDateStr: prevDateStr,
    })
  }

  checkSeg(prevShift.start, prevShift.end, prevShift.type)
  if (prevShift.start2 && prevShift.end2) {
    checkSeg(prevShift.start2, prevShift.end2, prevShift.type2 || prevShift.type)
  }
  return result
}

// ─── Bar helpers ─────────────────────────────────────────────────────────
// Day box axis: left edge = opening, right edge = closing. Without business hours
// it is the whole day; a closed day has nothing to scale to.
const CLOSED_AXIS = { start: 0, end: 1440, closed: true }
function dayAxis(dateStr) {
  const open = getOpenInterval(dateStr)
  if (open === undefined) return { start: 0, end: 1440 }
  return open || CLOSED_AXIS
}

// Column widths in %: proportional to opening hours, closed days narrow
function dayColumnWidths(axes, available) {
  const CLOSED_W = 6
  const closed = axes.filter((a) => a.closed).length
  const open = axes.reduce((n, a) => n + (a.closed ? 0 : a.end - a.start), 0)
  if (!open) return axes.map(() => available / axes.length)
  return axes.map((a) => (a.closed ? CLOSED_W : ((available - closed * CLOSED_W) * (a.end - a.start)) / open))
}

// Position of [s,e] inside the axis. Parts outside are clipped and flagged, and an
// interval completely outside stays visible as a sliver on that side.
function segGeom(s, e, axis) {
  const SLIVER = 4
  if (axis.closed) return { left: 0, width: 100, outL: true, outR: true }
  const p = (m) => ((m - axis.start) / (axis.end - axis.start)) * 100
  const left = Math.min(Math.max(p(s), 0), 100 - SLIVER)
  const right = Math.max(Math.min(p(e), 100), SLIVER)
  return { left, width: Math.max(right - left, SLIVER), outL: s < axis.start, outR: e > axis.end }
}

function _segStyle(geom) {
  return `left:${geom.left.toFixed(3)}%;width:${geom.width.toFixed(3)}%`
}

function _segOutCls(geom) {
  return (geom.outL ? ' seg-out-l' : '') + (geom.outR ? ' seg-out-r' : '')
}

// "9–17", "9:30–17:30"
function shortTime(t) {
  return String(t).replace(/^0(?=\d)/, '').replace(':00', '')
}

function shortRange(start, end) {
  return `${shortTime(start)}–${shortTime(end)}`
}

function _violationBadge(gapH, what) {
  return gapH == null
    ? ''
    : `<span class="gap-badge" title="Ανάπαυση ${gapH} ώρες από προηγ. ${what} (ελάχιστο 11)">⚠${gapH}</span>`
}

// Labels that do not fit in their bar go next to it, on the side with more room
function _moveNarrowLabels(table) {
  const moves = []
  table.querySelectorAll('.seg > .seg-lbl').forEach((lbl) => {
    const seg = lbl.parentElement
    if (lbl.getBoundingClientRect().width <= seg.clientWidth - 2) return
    const left = seg.offsetLeft
    const right = seg.parentElement.clientWidth - left - seg.offsetWidth
    moves.push({ lbl, bar: seg.parentElement, left, right, width: seg.offsetWidth })
  })
  moves.forEach(({ lbl, bar, left, right, width }) => {
    lbl.parentElement._label = lbl // still reachable while dragging
    lbl.parentElement.querySelector('.seg-hours')?.remove()
    lbl.classList.add('seg-lbl-out')
    if (right >= left) lbl.style.left = `${left + width + 3}px`
    else lbl.style.right = `${right + width + 3}px`
    bar.appendChild(lbl)
  })
}

let _gridResizeTimer = null
window.addEventListener?.('resize', () => {
  clearTimeout(_gridResizeTimer)
  _gridResizeTimer = setTimeout(renderGrid, 150)
})

// For each shown day: how a same-type absence continues. prev/next = joined to the
// neighbour box, labelWidth = width of the whole run in % of its first box.
function absenceRuns(shifts, cols) {
  const same = (i, j) => isPaidOrUnpaidAbsence(shifts[i]) && shifts[j]?.type === shifts[i].type
  return shifts.map((_, i) => {
    let end = i
    let width = cols[i]
    while (same(end, end + 1)) width += cols[++end]
    return { prev: same(i, i - 1), next: end > i, labelWidth: (width / cols[i]) * 100 }
  })
}

// Next to the name, in the week where the extra rest is owed
function sundayDebtBadge(vat, monday) {
  const d = sundayRestDebt(vat, monday)
  if (!d) return ''
  const state = !d.scheduled ? 'todo' : d.ok ? 'ok' : 'bad'
  return `<span class="sunday-badge sunday-${state}" title="${sundayDebtText(d)}">${d.scheduled && d.ok ? '✓' : ''}+1 ρεπό</span>`
}

// Next to the name, when a holiday took the place of a rest day
function holidayRestBadge(vat, monday) {
  const h = holidayRestStatus(vat, monday)
  return h?.missing
    ? `<span class="sunday-badge sunday-bad" title="${holidayRestText(h)}">λείπει ρεπό</span>`
    : ''
}

// Under the Sunday shift that causes it
function sundayNote(vat, dateStr) {
  if (!specialSunday(dateStr) || shiftTotalHours(data.shifts[`${vat}_${dateStr}`]) <= SUNDAY_FREE_HOURS) return ''
  return '<div class="sunday-note" title="Πάνω από 5 ώρες: ένα επιπλέον ρεπό την επόμενη εβδομάδα">&gt;5ω → +1 ρεπό</div>'
}

// People, hours and shortage of one day for the footer row
function _dayTotalsCell(dateStr) {
  let people = 0
  let hours = 0
  data.employees.forEach((emp) => {
    const s = data.shifts[`${emp.vat}_${dateStr}`]
    if (!isWorkingType(s)) return
    people++
    hours += shiftTotalHours(s)
  })
  const short = shortagesForDate(dateStr)
  const text = people ? `<b>${people}</b> άτ. · ${Math.round(hours * 10) / 10}ω` : '–'
  const warn = short.length
    ? `<span class="day-short" title="${short.map(shortageText).join('\n')}">⚠</span>`
    : ''
  const { axis, closed } = timelineAxis(dateStr)
  let hourly = ''
  // Without business hours the cells are too narrow. Nobody there and nobody needed: blank
  if (!closed && data.planning?.hours) {
    const cells = timelineCells(axis)
    hourly = `<div class="day-staff">${hourlyStaff(dateStr, cells, axis, closed)
      .map((x, i) => `<span class="staff-count-cell ${x.have || x.need ? x.cls : ''}" style="flex:${cells[i].end - cells[i].start} 1 0" title="${minToStr(cells[i].start)}–${minToStr(cells[i].end)}: ${x.need ? `${x.have} από ${x.need}` : x.have} άτομα">${x.have || x.need ? x.have : ''}</span>`)
      .join('')}</div>`
  }
  return `<td class="day-total${short.length ? ' day-total-short' : ''}">${warn}${text}${hourly}</td>`
}

function minToStr(minutes) {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// ─── Spillover segment helper ─────────────────────────────────────────────
// Part of the previous day's overnight shift that falls in this day's box. When the
// previous box already reaches past midnight (late closing), it shows that part itself.
function _visibleSpillover(spilloverSegs, dateStr) {
  const axis = dayAxis(dateStr)
  const prev = dayAxis(plusDaysISO(dateStr, -1))
  const shownByPrev = prev.closed ? 0 : prev.end - 1440
  return (spilloverSegs || []).filter(
    (seg) => !axis.closed && seg.endMinutes > Math.max(axis.start, shownByPrev),
  )
}

function _renderSpilloverSegs(segs, vat, axis) {
  return segs
    .map(
      (seg) =>
        `<div class="seg ${seg.cls} seg-spillover" style="${_segStyle(segGeom(axis.start, seg.endMinutes, axis))}" title="${seg.title}" onclick="event.stopPropagation();handleDayCellClick(event,'${vat}','${seg.originDateStr}')"></div>`,
    )
    .join('')
}

// ─── Schedule bar ─────────────────────────────────────────────────────────
function renderShiftBar(shift, isHolSun, gapHours, prevGapH, spilloverSegs, vat, dateStr, run = {}) {
  const gapLbl = gapHours != null ? `<span class="bar-gap-lbl">${gapHours}</span>` : ''
  const axis = dayAxis(dateStr)
  const spillHtml = _renderSpilloverSegs(spilloverSegs, vat, axis)
  const hasSpill = !!spillHtml
  const extL = hasSpill ? ' bar-extends-left' : ''

  if (!shift) {
    const holiday = data.employees.some((e) => String(e.vat) === String(vat)) && holidayNotRest(vat, dateStr)
    const holLbl = holiday ? '<span class="bar-lbl bar-holiday-lbl">ΑΡΓΙΑ</span>' : ''
    return `<div class="bar-wrap${extL}"><div class="bar bar-empty">${spillHtml}${gapLbl || holLbl}</div></div>`
  }
  if (isWorkingType(shift)) {
    return _buildWorkBar(shift, isHolSun, prevGapH, spillHtml, axis, vat, dateStr)
  }
  if (shift.type === 'AN') {
    return `<div class="bar-wrap${extL}"><div class="bar bar-rest">${spillHtml}${gapLbl || `<span class="bar-lbl">${shift.locked ? '🔒 ' : ''}ΡΕΠΟ</span>`}</div></div>`
  }
  if (isNonWorkingType(shift)) {
    return `<div class="bar-wrap${extL}"><div class="bar bar-me">${spillHtml}<span class="bar-lbl">ΜΕ</span></div></div>`
  }
  // Absence
  const paid = isPaidAbsenceType(shift.type)
  const name = absenceLabel(shift.type)
  const runCls = (run.prev ? ' run-prev' : '') + (run.next ? ' run-next' : '')
  // A run is labelled once, across all its days, with room for the full name
  let label = `<span class="bar-lbl">${shift.type}</span>`
  if (run.prev) label = ''
  else if (run.next) label = `<span class="bar-lbl run-lbl" style="width:${run.labelWidth.toFixed(2)}%">${escHtml(name)}</span>`
  const cls = shift.type === 'ΑΔΚΑΝ' ? 'bar-leave' : paid ? 'bar-paid' : 'bar-unpaid'
  const span = timelineAbsenceRun(vat, dateStr, shift.type)
  const range = span.from === span.to ? '' : ` (${_dayMonth(span.from)}–${_dayMonth(span.to)})`
  return `<div class="bar-wrap${extL}"><div class="bar ${cls}${runCls}" title="${escHtml(name)}${range}">${spillHtml}${label}</div></div>`
}

function _buildWorkBar(shift, isHolSun, prevGapH, spillHtml, axis, vat, dateStr) {
  const segs = []
  const addSeg = (start, end, type, slot) => {
    const sm = toMinutes(start)
    let em = toMinutes(end)
    if (sm === null || em === null) return
    if (em <= sm) em += 1440
    const cls = isHolSun ? 'seg-holiday' : type === 'ΤΗΛ' ? 'seg-tel' : 'seg-work'
    segs.push({ sm, em, cls, slot, title: `${start}–${end}`, label: shortRange(start, end) })
  }
  addSeg(shift.start, shift.end, shift.type, 1)
  if (shift.start2 && shift.end2) addSeg(shift.start2, shift.end2, shift.type2 || shift.type, 2)
  if (!segs.length) return `<div class="bar-wrap"><div class="bar bar-empty">${spillHtml || ''}</div></div>`

  segs.sort((a, b) => a.sm - b.sm)
  const hasOvernight = axis.end === 1440 && segs.some((s) => s.em > 1440)
  const hasSpill = !!spillHtml
  const extCls = (hasSpill ? ' bar-extends-left' : '') + (hasOvernight ? ' bar-extends-right' : '')

  let segHtml = spillHtml || ''

  const totalH = segs.reduce((n, s) => n + (s.em - s.sm) / 60, 0)
  const totalLbl = `<span class="seg-hours">${Math.round(totalH * 10) / 10}ω</span>`
  const fullTitle = segs.map((s) => s.title).join(' + ')

  if (axis.closed) {
    // Nothing to scale to: one full box, flagged, with the hours as text
    const label = segs.map((s) => s.label).join(' ')
    segHtml += `<div class="seg ${segs[0].cls} seg-out-l seg-out-r" style="left:0;width:100%" title="${fullTitle} (κλειστά)"><span class="seg-lbl">${label}</span></div>`
  } else {
    segs.forEach((s, idx) => {
      // A shift running into a next day that continues from midnight is drawn there
      const end = hasOvernight ? Math.min(s.em, 1440) : s.em
      const geom = segGeom(s.sm, end, axis)
      // Total hours once, on the last part
      const lbl = `<span class="seg-lbl">${shift.locked ? '🔒 ' : ''}${s.label}</span>${idx === segs.length - 1 ? totalLbl : ''}`
      // Hours over the daily limits, as a line under the bar
      const over = totalH > (getRule('dailyYeThreshold') || 8)
        ? `<div class="seg-over"><div class="timeline-segments" style="${segmentsStyle(s.sm, s.em, { start: axis.start, end: hasOvernight ? 1440 : axis.end })}">${buildTimelineSegments(s.sm / 60, s.em / 60, vat, dateStr)}</div></div>`
        : ''
      segHtml += `<div class="seg seg-drag ${s.cls}${_segOutCls(geom)}" style="${_segStyle(geom)}" data-employee-id="${vat}" data-date="${dateStr}" data-hours-count="${(axis.end - axis.start) / 60}" data-slot="${s.slot}" title="${s.title} — κλικ για επεξεργασία, σύρετε τα άκρα ή όλη τη μπάρα">${lbl}${over}${_HANDLES.left}${_HANDLES.right}</div>`
    })
  }

  return `<div class="bar-wrap${extCls}">${_violationBadge(prevGapH, 'βάρδια')}<div class="bar bar-work">${segHtml}</div></div>`
}

// ─── Cell click → shift modal ─────────────────────────────────────────────
function handleDayCellClick(event, vat, dateStr) {
  if (!_editMode || _timelineDragged) return // locked, or the click that ends a drag
  if (!data.employees.some((e) => String(e.vat) === String(vat))) return // virtual employee
  if (!event.ctrlKey && !event.metaKey && !selectedCells.length) return _quickClick(event, String(vat), dateStr)
  handleCellClick(event, String(vat), dateStr)
}

// ─── Edit mode ────────────────────────────────────────────────────────────
// Off (as on every load): the grid and the day popup only show, nothing in them changes.
// On: a click fills an empty cell, a double click edits a filled one.
let _editMode = false
let _quickFilled = null // cell filled by the last click: its double click must not open the form

function toggleEditMode() {
  _editMode = !_editMode
  document.getElementById('editModeBtn').setAttribute('aria-pressed', _editMode)
  document.body.classList.toggle('edit-mode', _editMode)
  clearSelection() // redraws the grid too
}

function _quickClick(event, vat, dateStr) {
  const key = `${vat}_${dateStr}`
  const again = event.detail > 1
  if (!again) _quickFilled = null
  if (data.shifts[key]) {
    // detail 0 = Enter on the keyboard
    if (event.detail !== 1 && _quickFilled !== key) openShiftModal(vat, dateStr)
    return
  }
  if (again && _quickFilled === key) return
  _quickFilled = key
  const error = quickFill(vat, dateStr)
  if (error) alert(error)
}

// '' = written (or the user said no), text = why not
function quickFill(vat, dateStr) {
  const emp = data.employees.find((e) => String(e.vat) === String(vat))
  const shift = defaultShift(emp, dateStr)
  if (!shift)
    return getOpenInterval(dateStr) === null ? 'Η επιχείρηση είναι κλειστή' : 'Ο εργαζόμενος δεν είναι διαθέσιμος αυτή την ημέρα'
  return writeShift(vat, dateStr, shift)
}

// Same rules as the shift form. '' = written (or the user said no), text = why not
function writeShift(vat, dateStr, shift) {
  const max = window.MAX_SHIFT_HOURS || 13
  if (shiftTotalHours(shift) > max) return `Οι ώρες βάρδιας δεν μπορούν να υπερβαίνουν τις ${max} ώρες`
  // Rest and leave are free, as in the form
  for (const check of isWorkingType(shift) ? [validate11hRestBetweenDays, validate24hRestInAny7Days] : []) {
    const r = check(vat, dateStr, shift)
    if (!r.ok) return r.msg
  }
  if (isWorkingType(shift) && !confirmPlanning([{ vat, dateStr, shift }])) return ''
  data.shifts[`${vat}_${dateStr}`] = shift
  saveData()
  renderAll()
  return ''
}

// Empties the 7 days on screen. Leave and locked cells stay; fixed rest days are filled in again.
function clearShownWeek() {
  if (!_editMode) return
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => plusDaysISO(formatDate(viewStart), i))
  const keys = []
  let kept = 0
  visibleEmployees(days).forEach((e) =>
    days.forEach((ds) => {
      const s = data.shifts[`${e.vat}_${ds}`]
      if (!s) return
      if (s.locked || isPaidOrUnpaidAbsence(s)) kept++
      else if (s.type !== 'AN' || specialSunday(ds) || !isEmployed(e, ds) || !getRestDaysForEmployee(e.vat).includes(_dowOf(ds))) keys.push(`${e.vat}_${ds}`)
    }),
  )
  const range = `${formatDisplayDate(parseISODateLocal(days[0]))} – ${formatDisplayDate(parseISODateLocal(days[6]))}`
  const stay = kept ? `\nΜένουν ${kept} άδειες ή κλειδωμένα κελιά.` : ''
  if (!keys.length) return alert(`Δεν υπάρχει κάτι για καθαρισμό (${range}).${stay}`)
  if (!confirm(`Να καθαριστεί το πρόγραμμα ${range};\nΘα διαγραφούν ${keys.length} εγγραφές.${stay}\n\nΔεν υπάρχει αναίρεση.`)) return
  keys.forEach((k) => delete data.shifts[k])
  selectedCells = []
  updateSelectionUI()
  _ensureRestForView()
  saveData()
  renderAll()
}

// ─── Right click: everything that can be done with a cell ─────────────────
let _cellMenu = [] // actions of the open menu, in the order of its buttons

function openCellMenu(e) {
  if (!_editMode) return
  const td = e.target.closest('td.day-cell')
  const emp = td && data.employees.find((x) => String(x.vat) === td.dataset.vat)
  if (!emp) return
  e.preventDefault()
  _cellMenu = cellMenuItems(emp, td.dataset.date)
  const button = (x, i) =>
    `<button type="button" class="${x.cls || ''}" onclick="runCellMenu(${i})"><span>${escHtml(x.label)}</span>${x.hint ? `<small>${escHtml(x.hint)}</small>` : ''}</button>`
  const group = (g) => _cellMenu.map((x, i) => (x.group === g ? button(x, i) : '')).join('')
  const menu = document.getElementById('cellMenu')
  const leaves = group('leaves')
  menu.innerHTML =
    `<div class="cell-menu-title">${escHtml(employeeLabel(emp))} · ${formatDisplayDate(parseISODateLocal(td.dataset.date))}</div>` +
    ['edit', 'work', 'off', 'leave'].map(group).filter(Boolean).join('<hr>') +
    (leaves ? `<details ontoggle="_placeCellMenu()"><summary>Όλες οι άδειες</summary>${leaves}</details>` : '') +
    `<hr>${group('end')}`
  menu._at = { x: e.clientX, y: e.clientY }
  menu.showPopover()
  _placeCellMenu()
  menu.querySelector('button').focus({ preventScroll: true })
}

// Next to the pointer, always whole on screen
function _placeCellMenu() {
  const menu = document.getElementById('cellMenu')
  menu.style.left = `${Math.max(8, Math.min(menu._at.x, innerWidth - menu.offsetWidth - 8))}px`
  menu.style.top = `${Math.max(8, Math.min(menu._at.y, innerHeight - menu.offsetHeight - 8))}px`
}

function runCellMenu(i) {
  document.getElementById('cellMenu').hidePopover()
  const error = _cellMenu[i].run()
  if (error) alert(error)
}

function cellMenuKey(e) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
  if (!step) return
  e.preventDefault()
  const all = [...document.querySelectorAll('#cellMenu button, #cellMenu summary')].filter((x) => x.offsetParent || x.getClientRects().length)
  all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus()
}

function cellMenuItems(emp, dateStr) {
  const vat = String(emp.vat)
  // A selected cell stands for the whole selection
  if (selectedCells.some((c) => c.employeeId === vat && c.dateStr === dateStr))
    return [
      { group: 'edit', label: `Επεξεργασία επιλεγμένων (${selectedCells.length})…`, run: openShiftModalForSelection },
      { group: 'end', label: 'Ακύρωση επιλογής', run: clearSelection },
    ]

  const key = `${vat}_${dateStr}`
  const cur = data.shifts[key]
  const items = [{ group: 'edit', label: 'Επεξεργασία…', run: () => openShiftModal(vat, dateStr) }]
  const put = (shift) => () => writeShift(vat, dateStr, cur?.locked && !isPaidOrUnpaidAbsence(shift) ? { ...shift, locked: true } : shift)
  const same = (s) => cur && ['type', 'start', 'end', 'start2', 'end2', 'type2'].every((f) => cur[f] === s[f])
  const add = (group, label, shift, hint) => {
    if (!same(shift)) items.push({ group, label, hint, run: put(shift) })
  }

  const def = defaultShift(emp, dateStr)
  const work = isWorkingType(cur)
  if (def) {
    const len = Math.round(shiftTotalHours(def) * 60)
    const byStart = candidateShifts(emp, dateStr, len).sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
    const offered = new Set()
    const offer = (label, s) => {
      if (!s || offered.has(s.start)) return
      offered.add(s.start)
      add('work', label, s, shortRange(s.start, s.end))
    }
    offer('Προεπιλεγμένο πρόγραμμα', def)
    offer('Πρωί', byStart[0])
    offer('Βράδυ', byStart[byStart.length - 1])
  }
  const base = work ? cur : def
  if (base && base.type !== 'ΤΗΛ') add('work', 'Τηλεργασία', { ...base, type: 'ΤΗΛ', ...(base.start2 ? { type2: 'ΤΗΛ' } : {}) }, shortRange(base.start, base.end))
  if (work && cur.type === 'ΤΗΛ') add('work', 'Στην επιχείρηση', { ...cur, type: 'ΕΡΓ', ...(cur.start2 ? { type2: 'ΕΡΓ' } : {}) }, shortRange(cur.start, cur.end))

  add('off', 'Ρεπό', { type: 'AN' })
  add('off', 'Μη εργασία', { type: 'ΜΕ' })
  const common = ['ΑΔΚΑΝ', 'ΑΔΑΣ']
  common.forEach((c) => add('leave', absenceLabel(c), { type: c }))
  getAdeies().forEach((a) => a.code !== 'ΜΕ' && !common.includes(a.code) && add('leaves', a.name, { type: a.code }))

  if (cur && !isPaidOrUnpaidAbsence(cur))
    items.push({
      group: 'end',
      label: cur.locked ? 'Ξεκλείδωμα' : 'Κλείδωμα',
      run: () => {
        const { locked, ...rest } = cur
        data.shifts[key] = locked ? rest : { ...rest, locked: true }
        saveData()
        renderAll()
      },
    })
  items.push({ group: 'end', label: 'Επιλογή κελιού', hint: 'Ctrl+κλικ', run: () => toggleCellSelection(vat, dateStr) })
  items.push({ group: 'end', label: 'Ημέρα (timeline)', run: () => openGridDayTimeline(dateStr) })
  if (cur)
    items.push({
      group: 'end',
      label: 'Εκκαθάριση',
      cls: 'danger',
      run: () => {
        delete data.shifts[key]
        saveData()
        renderAll()
      },
    })
  return items
}

// ─── renderAll shim (called by existing modules after save/change) ─────────
function renderAll() {
  renderGrid()
  if (document.getElementById('timelineModal')?.classList.contains('active')) renderTimeline()
  if (['scheduleModal', 'schedPanel-leaves'].every((id) => document.getElementById(id)?.classList.contains('active'))) renderLeaves()
  renderCompanyName()
}

// ─── Employee list modal ──────────────────────────────────────────────────
function openEmployeeListModal() {
  renderEmployeeList()
  document.getElementById('employeeListModal').classList.add('active')
}

function renderEmployeeList() {
  const list = document.getElementById('empListBody')
  if (!list) return
  if (!data.employees.length) {
    list.innerHTML = '<p style="color:light-dark(#999, #bfb2d8);text-align:center;padding:16px">Δεν υπάρχουν εργαζόμενοι</p>'
    return
  }
  const today = formatDate(new Date())
  const here = data.employees.filter((e) => isEmployed(e, today))
  const left = data.employees.filter((e) => !isEmployed(e, today))
  list.innerHTML = [...here, ...(left.length ? ['left'] : []), ...left]
    .map((emp) => {
      if (emp === 'left') return '<h3 class="emp-left-title">Αποχώρησαν</h3>'
      return `<div class="emp-list-item">
      <div>
        <strong>${escHtml(employeeLabel(emp))}</strong>
        <span style="color:light-dark(#888, #bfb2d8);font-size:12px;margin-left:6px">ΑΦΜ: ${emp.vat}${emp.leftOn ? ` · ${emp.leftOn < today ? 'έως' : 'αποχωρεί'} ${formatDisplayDate(parseISODateLocal(emp.leftOn))}` : ''}</span>
      </div>
      <div>
        <button class="btn-sm btn-secondary" onclick="closeModal('employeeListModal');openEmployeeModal('${emp.vat}')">✏ Επεξεργασία</button>
        ${emp.leftOn ? `<button class="btn-sm btn-secondary" onclick="restoreEmployee('${emp.vat}')">↶ Επαναφορά</button>` : ''}
        <button class="btn-sm btn-danger" onclick="deleteEmployee('${emp.vat}')">× Διαγραφή</button>
      </div>
    </div>`
    })
    .join('')
}

// ─── Generic modal close ──────────────────────────────────────────────────
function closeModal(id) {
  const el = document.getElementById(id)
  if (el) el.classList.remove('active')

  // Reset shift modal title when closing
  if (id === 'shiftModal') {
    const title = el?.querySelector('h2')
    if (title) title.textContent = '✏ Επεξεργασία Βάρδιας'
  }
}

// ─── Override renderSchedule so timeline drag-saves redraw the bar grid ───
function renderSchedule() {
  renderGrid()
}

// ─── Timeline integration ─────────────────────────────────────────────────

// Wrap timeline.js's renderTimeline to adapt it to this grid.
// IMPORTANT: use window assignment (not function declaration) to avoid hoisting
// shadowing the timeline.js version before we can capture it.
const _origRenderTimeline = typeof renderTimeline === 'function' ? renderTimeline : null
window.renderTimeline = function () {
  if (!document.getElementById('timelineModal')?.classList.contains('active')) return
  if (_origRenderTimeline) _origRenderTimeline()
  // Replace day-selector buttons with simple arrow navigation
  _replaceTimelineDaySelector()
  moveTimelineLabels()
}

function _replaceTimelineDaySelector() {
  const sel = document.getElementById('timelineDaySelector')
  if (!sel) return
  const dayDate = new Date(currentWeekStart)
  dayDate.setDate(dayDate.getDate() + (selectedTimelineDay || 0))
  sel.innerHTML = `
    <button class="timeline-day-btn" onclick="_timelineNavDay(-1)"
            style="font-size:16px;padding:4px 10px">◀</button>
    <button class="timeline-day-btn" onclick="_timelineNavDay(1)"
            style="font-size:16px;padding:4px 10px">▶</button>`
}

// Navigate timeline by one day, crossing week boundaries freely
function _timelineNavDay(delta) {
  let day = (selectedTimelineDay || 0) + delta
  if (day < 0) {
    currentWeekStart = new Date(currentWeekStart)
    currentWeekStart.setDate(currentWeekStart.getDate() - 7)
    day = 6
  } else if (day > 6) {
    currentWeekStart = new Date(currentWeekStart)
    currentWeekStart.setDate(currentWeekStart.getDate() + 7)
    day = 0
  }
  selectedTimelineDay = day
  renderTimeline()
}

// Open the timeline modal for a date string (YYYY-MM-DD) clicked from the header
function openGridDayTimeline(dateStr) {
  const d = parseISODateLocal(dateStr)
  currentWeekStart = getMonday(new Date(d))
  // 0=Mon … 6=Sun mapping used by timeline.js
  const jsDay = d.getDay()
  selectedTimelineDay = jsDay === 0 ? 6 : jsDay - 1
  // Shown first: label placement needs real widths
  document.getElementById('timelineModal').classList.add('active')
  renderTimeline()
}

// ─── Schedule modal (tabbed) ──────────────────────────────────────────────

function openScheduleModal(tab) {
  _schedTabSwitch(tab || 'load')
  document.getElementById('scheduleModal').classList.add('active')
}

function _schedTabSwitch(name) {
  ;['load', 'save', 'check', 'print', 'summary', 'leaves'].forEach((t) => {
    document.getElementById(`schedTab-${t}`).classList.toggle('active', t === name)
    document.getElementById(`schedPanel-${t}`).classList.toggle('active', t === name)
  })
  const now = viewStart || new Date()
  if (name === 'check') {
    const el = document.getElementById('schedCheckMonth')
    if (!el.value) el.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  }
  if (name === 'summary') openSummary()
  if (name === 'leaves') openLeaves()
  if (name === 'print') {
    document.getElementById('schedPrintDate').value = formatDate(getMonday(now))
  }
}

function exportScheduleAsJson() {
  // The same clean form that is stored
  const json = JSON.stringify(sanitizeStateForPersist(data), null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `eschedule_${formatDate(new Date())}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000) // some browsers read it after the click
}

function printWeeklySchedule() {
  if (typeof printSchedule !== 'function') {
    alert('Σφάλμα: το print-schedule.js δεν φορτώθηκε σωστά.')
    return
  }
  const input = document.getElementById('schedPrintDate')
  // Ensure a default date is always present
  if (!input.value) input.value = formatDate(getMonday(viewStart || new Date()))
  const dateVal = input.value
  if (!dateVal) {
    alert('Επιλέξτε ημερομηνία για εκτύπωση.')
    return
  }

  try {
    const monday = getMonday(parseISODateLocal(dateVal))
    const saved = currentWeekStart
    currentWeekStart = monday
    printSchedule()
    currentWeekStart = saved
  } catch (e) {
    console.error('printWeeklySchedule error:', e)
    alert('Σφάλμα εκτύπωσης: ' + e.message)
  }
}

// ─── Schedule correctness check ──────────────────────────────────────────

function runScheduleCheck() {
  const monthVal = document.getElementById('schedCheckMonth').value // "YYYY-MM"
  if (!monthVal) return
  const [year, month] = monthVal.split('-').map(Number)
  const from = new Date(year, month - 1, 1)
  const to = new Date(year, month, 0) // last day of month

  const violations = []
  const maxShiftH = window.MAX_SHIFT_HOURS || 13

  // Build the date list within range, plus one day before for boundary rest checks
  const rangeDates = []
  for (let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) rangeDates.push(formatDate(new Date(d)))

  const prevDay = new Date(from)
  prevDay.setDate(prevDay.getDate() - 1)
  const allDates = [formatDate(prevDay), ...rangeDates]

  data.employees.forEach((emp) => {
    // ── Per-day + consecutive-day checks ──────────────────────────────
    let lastWork = null // { dateStr, endMin } — endMin relative to midnight of dateStr

    allDates.forEach((dateStr) => {
      const shift = data.shifts[`${emp.vat}_${dateStr}`]
      if (!shift || !isWorkingType(shift)) return

      const [sh, sm] = (shift.start || '00:00').split(':').map(Number)
      const startMin = sh * 60 + sm

      // 11h rest against previous working day
      if (lastWork) {
        const daysDiff = (parseISODateLocal(dateStr) - parseISODateLocal(lastWork.dateStr)) / 86400000
        const gapMin = startMin + daysDiff * 1440 - lastWork.endMin
        if (gapMin < 11 * 60 && rangeDates.includes(dateStr)) {
          const gapH = Math.round((gapMin / 60) * 10) / 10
          violations.push({
            sev: 'error',
            emp,
            date: dateStr,
            msg: `Ανάπαυση ${gapH}ω < 11ω (από ${lastWork.dateStr})`,
          })
        }
      }

      // Max shift hours + split gap
      const s1 = toMinutes(shift.start)
      let e1 = toMinutes(shift.end)
      if (s1 != null && e1 != null) {
        if (e1 <= s1) e1 += 1440
        let totalWorkMin = e1 - s1
        if (shift.start2 && shift.end2) {
          const s2 = toMinutes(shift.start2)
          let e2 = toMinutes(shift.end2)
          if (s2 != null && e2 != null) {
            if (e2 <= s2) e2 += 1440
            const gapMin = s2 - toMinutes(shift.end) // raw gap between parts
            if (gapMin < 180 && rangeDates.includes(dateStr))
              violations.push({
                sev: 'error',
                emp,
                date: dateStr,
                msg: `Κενό split βάρδιας ${Math.round((gapMin / 60) * 10) / 10}ω < 3ω`,
              })
            totalWorkMin += e2 - s2
          }
        }
        if (totalWorkMin / 60 > maxShiftH && rangeDates.includes(dateStr))
          violations.push({
            sev: 'error',
            emp,
            date: dateStr,
            msg: `Ώρες βάρδιας ${Math.round((totalWorkMin / 60) * 10) / 10}ω > max ${maxShiftH}ω`,
          })
      }

      // Track last work end (use end of last segment; handle overnight)
      const endKey = shift.end2 || shift.end
      const refKey = shift.start2 || shift.start
      const [eh, em] = (endKey || '00:00').split(':').map(Number)
      const [rh, rm] = (refKey || '00:00').split(':').map(Number)
      let endMin = eh * 60 + em
      if (endMin <= rh * 60 + rm) endMin += 1440
      lastWork = { dateStr, endMin }
    })

    // ── 24h rest: one check per Mon–Sun week overlapping the range ───
    const checkedWeeks = new Set()
    rangeDates.forEach((dateStr) => {
      const weekKey = formatDate(getMonday(parseISODateLocal(dateStr)))
      if (checkedWeeks.has(weekKey)) return
      checkedWeeks.add(weekKey)
      if (typeof validate24hRestInAny7Days === 'function') {
        const chk = validate24hRestInAny7Days(emp.vat, weekKey)
        if (!chk.ok)
          violations.push({
            sev: 'error',
            emp,
            date: weekKey,
            msg: `Εβδ. ${weekKey}: δεν υπάρχει 24ω συνεχής ανάπαυση`,
          })
      }
    })
  })

  // ── Business hours, availability and staffing (warnings) ────────────
  rangeDates.forEach((dateStr) => {
    data.employees.forEach((emp) => {
      shiftPlanningProblems(emp.vat, dateStr, data.shifts[`${emp.vat}_${dateStr}`]).forEach((msg) =>
        violations.push({ sev: 'warn', emp, date: dateStr, msg }),
      )
    })
    // Extra rest owed for a Sunday over 5 hours, once per week
    const monday = getWeekKeyFromDateStr(dateStr)
    if (dateStr === monday || dateStr === rangeDates[0])
      data.employees.forEach((emp) => {
        const debt = sundayRestDebt(emp.vat, monday)
        if (debt && debt.scheduled && !debt.ok)
          violations.push({ sev: 'error', emp, date: monday, msg: sundayDebtText(debt) })
        const hol = holidayRestStatus(emp.vat, monday)
        if (hol?.missing) violations.push({ sev: 'error', emp, date: monday, msg: holidayRestText(hol) })
      })
    // Skip weeks that have not been scheduled at all
    if (!data.employees.some((e) => calculateWeekHours(e.vat, getMonday(parseISODateLocal(dateStr))) > 0)) return
    coverGroups(dateStr).forEach((members, name) => {
      const gaps = groupGaps(members, dateStr)
      if (gaps.length)
        violations.push({ sev: 'warn', emp: null, date: dateStr, msg: `Ομάδα ${escHtml(name)}, δεν υπάρχει κανείς: ${groupGapsText(gaps)}` })
    })
    shortagesForDate(dateStr).forEach((s) =>
      violations.push({ sev: 'warn', emp: null, date: dateStr, msg: `Στελέχωση ${shortageText(s)}` }),
    )
  })

  _renderCheckResults(violations)
}

function _renderCheckResults(violations) {
  const el = document.getElementById('schedCheckResults')
  if (!violations.length) {
    el.innerHTML =
      '<div style="color:light-dark(#16a34a, #9cf7be);font-weight:600;padding:16px 0;font-size:14px">✅ Δεν βρέθηκαν παραβάσεις!</div>'
    return
  }

  const errors = violations.filter((v) => v.sev === 'error')
  const warnings = violations.filter((v) => v.sev === 'warn')

  let html = `<div style="font-size:12px;color:light-dark(#6b7280, #bfb2d8);margin-bottom:10px">
    ${errors.length ? `<span style="color:light-dark(#dc2626, #f79c9c);font-weight:600">🔴 ${errors.length} σφάλμα${errors.length !== 1 ? 'τα' : ''}</span>` : ''}
    ${errors.length && warnings.length ? '&nbsp;&nbsp;' : ''}
    ${warnings.length ? `<span style="color:light-dark(#d97706, #f7cd9c);font-weight:600">🟡 ${warnings.length} προειδοποίηση${warnings.length !== 1 ? 'εις' : ''}</span>` : ''}
  </div><div style="display:flex;flex-direction:column;gap:5px">`

  ;[...errors, ...warnings].forEach((v) => {
    const bg = v.sev === 'error' ? 'light-dark(#fef2f2, #57293b)' : 'light-dark(#fffbeb, #574629)'
    const border = v.sev === 'error' ? 'light-dark(#dc2626, #f97a92)' : 'light-dark(#d97706, #f7c368)'
    const icon = v.sev === 'error' ? '🔴' : '🟡'
    const dateLbl = v.date
      ? `<span style="color:light-dark(#6b7280, #bfb2d8);font-size:11px;margin-left:6px">${v.date}</span>`
      : ''
    html += `<div style="display:flex;gap:8px;align-items:flex-start;padding:7px 10px;
                         background:${bg};border-radius:6px;border-left:3px solid ${border}">
      <span style="flex-shrink:0">${icon}</span>
      <div>
        <span style="font-weight:600;font-size:12px">${escHtml(employeeLabel(v.emp))}</span>${dateLbl}
        <div style="font-size:12px;color:light-dark(#374151, #f1ebfc);margin-top:2px">${v.msg}</div>
      </div>
    </div>`
  })

  el.innerHTML = html + '</div>'
}

// ─── Summary modal ───────────────────────────────────────────────────────

function openSummary() {
  const input = document.getElementById('summaryMonth')
  if (!input.value) {
    const now = new Date()
    input.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  }
}

function renderSummary() {
  const monthVal = document.getElementById('summaryMonth').value
  const out = document.getElementById('summaryResults')
  if (!monthVal) {
    out.innerHTML = '<p style="color:light-dark(#9ca3af, #bfb2d8);font-size:13px">Επιλέξτε μήνα.</p>'
    return
  }

  if (!data.employees.length) {
    out.innerHTML = '<p style="color:light-dark(#9ca3af, #bfb2d8);font-size:13px">Δεν υπάρχουν εργαζόμενοι.</p>'
    return
  }
  out.innerHTML = _renderFoldingSummary(monthVal)
}

// ─── Detailed hour classification (30 buckets) ──────────────────────────
// 5 hour-categories × 3 day-types × 2 time-of-day = 30 buckets
const _H_CATS = ['within', 'additional', 'ye', 'yp', 'illegal']
const _D_TYPES = ['work', 'holiday', 'sunday']
const _T_TYPES = ['day', 'night']

function _emptyBuckets() {
  const b = {}
  _H_CATS.forEach((c) =>
    _D_TYPES.forEach((d) =>
      _T_TYPES.forEach((t) => {
        b[`${c}_${d}_${t}`] = 0
      }),
    ),
  )
  return b
}

function _classifyDayHours(employeeId, dateStr, withinLimit, isFullTime) {
  const buckets = _emptyBuckets()
  const shift = data.shifts[`${employeeId}_${dateStr}`]
  if (!shift || !isWorkingType(shift)) return buckets

  const yeThresh = getRule('dailyYeThreshold') || 8
  const ypThresh = getRule('dailyYpThreshold') || 9
  const illegalThresh = getRule('dailyIllegalThreshold') || 11
  const nightStartMin = getRule('nightStartMinutes') || 1320
  const nightEndMin = getRule('nightEndMinutes') || 360
  const withinThresh = withinLimit != null ? Math.min(withinLimit, yeThresh) : yeThresh

  // Day type: holiday > sunday > work
  const date = parseISODateLocal(dateStr)
  const dow = date.getDay()
  let dayType = 'work'
  if (isDateHoliday(date)) dayType = 'holiday'
  else if (dow === 0) dayType = 'sunday'

  // Walk through shift minute-by-minute
  const intervals = [{ start: shift.start, end: shift.end }]
  if (shift.start2 && shift.end2) intervals.push({ start: shift.start2, end: shift.end2 })
  let cumulMin = 0

  intervals.forEach((iv) => {
    const [sh, sm] = iv.start.split(':').map(Number)
    const [eh, em] = iv.end.split(':').map(Number)
    let sMin = sh * 60 + sm
    let eMin = eh * 60 + em
    if (eMin <= sMin) eMin += 1440

    for (let m = sMin; m < eMin; m++) {
      const tod = m % 1440
      const timeType = tod >= nightStartMin || tod < nightEndMin ? 'night' : 'day'
      const h = cumulMin / 60
      let cat
      if (h < withinThresh) cat = 'within'
      else if (h < yeThresh) cat = isFullTime ? 'ye' : 'additional'
      else if (h < ypThresh) cat = 'ye'
      else if (h < illegalThresh) cat = 'yp'
      else cat = 'illegal'

      buckets[`${cat}_${dayType}_${timeType}`] += 1 / 60
      cumulMin++
    }
  })

  const r = (v) => Math.round(v * 100) / 100
  Object.keys(buckets).forEach((k) => {
    buckets[k] = r(buckets[k])
  })
  return buckets
}

function _aggregateBuckets(target, source) {
  Object.keys(source).forEach((k) => {
    target[k] = Math.round(((target[k] || 0) + (source[k] || 0)) * 100) / 100
  })
  return target
}

function _bucketTotal(b) {
  let s = 0
  Object.values(b).forEach((v) => {
    s += v
  })
  return Math.round(s * 100) / 100
}

// Redistribute excess "within" hours to "additional" based on contract.
// Round-robin: classify each day Mon→Sun, tracking remaining weekly contract.
// Working days use dailyContract as within threshold.
// Rest days use whatever contract remains (capped at yeThresh).
// Returns array of { dateStr, buckets } for all 7 days.
function _roundRobinWeek(employeeId, weekStart) {
  const emp = data.employees.find((e) => String(e.vat) === String(employeeId))
  const weekContract = Number(emp?.weekWorkingHours ?? 40)
  const weekDays = Number(emp?.weekWorkingDays ?? 5) || 5
  const dailyContract = Math.round(weekContract / weekDays)
  const isFullTime = weekContract >= 40
  const restDays = getRestDaysForEmployee(employeeId)
  const yeThresh = getRule('dailyYeThreshold') || 8

  let remaining = weekContract
  const days = []

  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    const ds = formatDate(d)
    const dow = (d.getDay() + 6) % 7 // Mon=0..Sun=6
    const isRest = restDays.includes(dow)

    // Working day: fixed dailyContract; Rest day: whatever contract remains
    // Rotating rest: every day shares the remaining contract, so a 6th day is not "within"
    // An open Sunday is outside the week: only its premium counts, never weekly overtime
    // (being the last day, it takes nothing from the other days' share)
    const withinLimit = specialSunday(ds)
      ? yeThresh
      : !restDays.length
      ? Math.max(Math.min(remaining, dailyContract), 0)
      : isRest
        ? Math.max(Math.min(remaining, yeThresh), 0)
        : dailyContract

    const buckets = _classifyDayHours(employeeId, ds, withinLimit, isFullTime)

    // Deduct "within" hours consumed from remaining contract
    let dayWithin = 0
    Object.keys(buckets).forEach((k) => { if (k.startsWith('within_')) dayWithin += buckets[k] })
    remaining = Math.round((remaining - dayWithin) * 100) / 100

    days.push({ dateStr: ds, buckets })
  }

  return { days, weekContract }
}

// ─── Summary table rendering ─────────────────────────────────────────────
const _thS =
  'padding:3px 2px;font-size:10px;text-align:center;color:#fff;border:1px solid rgba(255,255,255,0.25);white-space:nowrap'

function _fmtV(v) {
  if (!v) return ''
  return v % 1 === 0 ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

// Build the 3-row column header for the bucket table
function _buildTableHead(thBg) {
  const catLabels = ['Εντός', 'Πρόσθετη', 'Υπερεργασία', 'Υπερωρίες', 'Παράνομες']
  const dayLabels = ['Εργ.', 'Αργία', 'Κυρ.']
  let r1 = `<th rowspan="3" style="${_thS};${thBg};text-align:left;min-width:80px;position:sticky;left:0;z-index:2"></th>`
  r1 += `<th rowspan="3" style="${_thS};${thBg};min-width:34px" title="Συμβατικές ώρες">Σύμβ.</th>`
  r1 += `<th rowspan="3" style="${_thS};${thBg};min-width:34px" title="Σύνολο ωρών">Σύν.</th>`
  let r2 = '', r3 = ''
  catLabels.forEach((c) => {
    r1 += `<th colspan="6" style="${_thS};${thBg}">${c}</th>`
    dayLabels.forEach((d) => {
      r2 += `<th colspan="2" style="${_thS};${thBg}">${d}</th>`
      r3 += `<th style="${_thS};${thBg}">Ημ.</th><th style="${_thS};${thBg}">Νυχ.</th>`
    })
  })
  return `<tr>${r1}</tr><tr>${r2}</tr><tr>${r3}</tr>`
}

// Render a data row (no toggle behavior)
function _bucketCells(buckets, contractHours, style) {
  const tdS = `text-align:center;padding:2px 3px;font-size:11px;border:1px solid light-dark(#e5e7eb, #453562);${style}`
  let html = `<td style="${tdS}">${_fmtV(contractHours)}</td>`
  html += `<td style="${tdS};font-weight:700">${_fmtV(_bucketTotal(buckets))}</td>`
  _H_CATS.forEach((c) => {
    _D_TYPES.forEach((d) => {
      _T_TYPES.forEach((t) => {
        html += `<td style="${tdS}">${_fmtV(buckets[`${c}_${d}_${t}`])}</td>`
      })
    })
  })
  return html
}

let _foldId = 0

function _renderFoldingSummary(monthVal) {
  _foldId = 0
  const [year, month] = monthVal.split('-').map(Number)
  const firstDay = new Date(year, month - 1, 1)
  const lastDay = new Date(year, month, 0)
  const thBg = 'background:light-dark(var(--navy), #4a3872)'

  // Collect unique week starts
  const weekStarts = []
  const seen = new Set()
  for (let d = new Date(firstDay); d <= lastDay; d.setDate(d.getDate() + 1)) {
    const mon = getMonday(new Date(d))
    const key = formatDate(mon)
    if (!seen.has(key)) { seen.add(key); weekStarts.push(mon) }
  }

  const employees = data.employees
  if (!employees.length) return '<p style="color:light-dark(#9ca3af, #bfb2d8);font-size:13px">Δεν υπάρχουν εργαζόμενοι.</p>'

  const grandBuckets = _emptyBuckets()
  let grandContract = 0
  let bodyHtml = ''

  employees.forEach((emp) => {
    const empId = String(emp.vat)

    // Gather per-employee month totals + per-week + per-day data
    const empBuckets = _emptyBuckets()
    let empContract = 0
    const weekRows = []

    weekStarts.forEach((ws) => {
      const wEnd = new Date(ws)
      wEnd.setDate(wEnd.getDate() + 6)
      const rangeStart = ws < firstDay ? firstDay : ws
      const rangeEnd = wEnd > lastDay ? lastDay : wEnd
      const wLabel = `${formatDate(rangeStart).slice(5)} — ${formatDate(rangeEnd).slice(5)}`

      // Use round-robin for consistent daily + weekly data
      const { days, weekContract: wkContract } = _roundRobinWeek(empId, ws)

      // Aggregate in-month days for week totals; track out-of-month within for contract
      const wBuckets = _emptyBuckets()
      let outWithin = 0
      const dayRows = []
      days.forEach((d) => {
        const dt = parseISODateLocal(d.dateStr)
        if (dt < firstDay || dt > lastDay) {
          Object.keys(d.buckets).forEach((k) => { if (k.startsWith('within_') && !specialSunday(d.dateStr)) outWithin += d.buckets[k] })
          return
        }
        _aggregateBuckets(wBuckets, d.buckets)
        if (_bucketTotal(d.buckets) === 0) return
        const dow = (dt.getDay() + 6) % 7
        const entry = data.shifts[`${empId}_${d.dateStr}`]
        let timeRange = ''
        if (entry && entry.start && entry.end) {
          timeRange = ` (${entry.start}-${entry.end})`
          if (entry.start2 && entry.end2) timeRange = ` (${entry.start}-${entry.end}, ${entry.start2}-${entry.end2})`
        }
        const dayLabel = `${DAY_ABBREV[dow]} ${d.dateStr.slice(8)}/${d.dateStr.slice(5, 7)}${timeRange}`
        dayRows.push({ label: dayLabel, buckets: d.buckets })
      })

      outWithin = Math.round(outWithin * 100) / 100
      const wContract = _bucketTotal(wBuckets) === 0 ? 0 : Math.max(0, Math.round((wkContract - outWithin) * 100) / 100)
      _aggregateBuckets(empBuckets, wBuckets)
      empContract += wContract

      weekRows.push({ label: wLabel, buckets: wBuckets, contract: wContract, dayRows })
    })

    empContract = Math.round(empContract * 100) / 100
    _aggregateBuckets(grandBuckets, empBuckets)
    grandContract += empContract

    // Build employee folding rows
    const empFoldId = `sf_${_foldId++}`
    const empLabel = escHtml(employeeLabel(emp))
    const empColor = 'light-dark(var(--navy), #f1ebfc)'
    const empBg = 'light-dark(var(--tint), #3d2e5e)'

    // Level 1: Employee month total (always visible, toggles only week rows)
    bodyHtml += `<tr class="summary-emp" style="cursor:pointer;background:${empBg}" onclick="document.querySelectorAll('.${empFoldId}_wk').forEach(r=>{r.style.display=r.style.display==='none'?'':'none'});var closing=this.querySelector('.sf-arrow').textContent==='\\u25BC';if(closing){document.querySelectorAll('.${empFoldId}_dy').forEach(r=>{r.style.display='none'});document.querySelectorAll('.${empFoldId}_wk .sf-arrow').forEach(a=>{a.textContent='\\u25B6'})}this.querySelector('.sf-arrow').textContent=closing?'\\u25B6':'\\u25BC'">`
    bodyHtml += `<td style="text-align:left;padding:3px 4px;font-size:12px;font-weight:700;border:1px solid light-dark(#e5e7eb, #453562);white-space:nowrap;position:sticky;left:0;z-index:1;background:${empBg};color:${empColor}"><span class="sf-arrow" style="font-size:9px;margin-right:4px;display:inline-block;width:10px">&#x25B6;</span>${empLabel}</td>`
    bodyHtml += _bucketCells(empBuckets, empContract, `font-weight:600;background:${empBg}`)
    bodyHtml += '</tr>'

    // Level 2: Week rows (hidden by default, each toggles day rows)
    weekRows.forEach((wr) => {
      const wkFoldId = `sf_${_foldId++}`
      bodyHtml += `<tr class="${empFoldId}_wk" style="display:none;cursor:pointer;background:light-dark(#f9fafb, #2a1f43)" onclick="event.stopPropagation();document.querySelectorAll('.${wkFoldId}').forEach(r=>{r.style.display=r.style.display==='none'?'':'none'});this.querySelector('.sf-arrow').textContent=this.querySelector('.sf-arrow').textContent==='\\u25B6'?'\\u25BC':'\\u25B6'">`
      bodyHtml += `<td style="text-align:left;padding:2px 4px 2px 20px;font-size:11px;font-weight:600;border:1px solid light-dark(#e5e7eb, #453562);white-space:nowrap;position:sticky;left:0;z-index:1;background:light-dark(#f9fafb, #2a1f43);color:light-dark(#374151, #f1ebfc)"><span class="sf-arrow" style="font-size:8px;margin-right:3px;display:inline-block;width:10px">&#x25B6;</span>${wr.label}</td>`
      bodyHtml += _bucketCells(wr.buckets, wr.contract, 'background:light-dark(#f9fafb, #2a1f43)')
      bodyHtml += '</tr>'

      // Level 3: Day rows (hidden by default)
      wr.dayRows.forEach((dr) => {
        bodyHtml += `<tr class="${empFoldId}_dy ${wkFoldId}" style="display:none;background:light-dark(#fff, #241a3a)">`
        bodyHtml += `<td style="text-align:left;padding:1px 4px 1px 40px;font-size:10px;border:1px solid light-dark(#e5e7eb, #453562);white-space:nowrap;position:sticky;left:0;z-index:1;background:light-dark(#fff, #241a3a);color:light-dark(#6b7280, #bfb2d8)">${dr.label}</td>`
        bodyHtml += _bucketCells(dr.buckets, '', 'font-size:10px;background:light-dark(#fff, #241a3a)')
        bodyHtml += '</tr>'
      })
    })
  })

  // Grand total row (always visible, not foldable)
  grandContract = Math.round(grandContract * 100) / 100
  const totalBg = 'light-dark(var(--tint), #3d2e5e)'
  bodyHtml += `<tr style="background:${totalBg}">`
  bodyHtml += `<td style="text-align:left;padding:3px 4px;font-size:12px;font-weight:700;border:1px solid light-dark(#e5e7eb, #453562);white-space:nowrap;position:sticky;left:0;z-index:1;background:${totalBg}">Σύνολο</td>`
  bodyHtml += _bucketCells(grandBuckets, grandContract, `font-weight:700;background:${totalBg}`)
  bodyHtml += '</tr>'

  return `<table style="border-collapse:collapse;border:1px solid light-dark(#d1d5db, #453562);font-family:inherit;width:100%">
    <thead>${_buildTableHead(thBg)}</thead><tbody>${bodyHtml}</tbody></table>`
}

// ─── Patch resetAllData to also reset viewStart ───────────────────────────
// Use window assignment (not function declaration) to avoid hoisting issue.
const _origResetAllData = typeof resetAllData === 'function' ? resetAllData : null
window.resetAllData = async function () {
  if (_origResetAllData) await _origResetAllData()
  viewStart = getMonday(new Date())
  currentWeekStart = new Date(viewStart)
  renderGrid()
}
