function renderTimeline() {
  const dayDate = new Date(currentWeekStart)
  dayDate.setDate(dayDate.getDate() + selectedTimelineDay)
  const dateStr = formatDate(dayDate)

  // Update modal title
  document.getElementById('timelineModalTitle').textContent =
    `📊 ${DAYS[selectedTimelineDay]}, ${formatDisplayDate(dayDate)} - Εργαζόμενοι`

  const { axis, closed } = timelineAxis(dateStr)
  const cells = timelineCells(axis)
  const hoursStart = axis.start / 60
  const hoursCount = (axis.end - axis.start) / 60
  const cellStyle = (c) => `flex:${c.end - c.start} 1 0`
  const isNight = (c) => c.start % 1440 >= getRule('nightStartMinutes') || c.start % 1440 < getRule('nightEndMinutes')
  const cellsHtml = cells
    .map((c) => `<div class="timeline-hour-cell ${isNight(c) ? 'night-hour' : closed ? 'business-closed' : 'business-open'}" style="${cellStyle(c)}"></div>`)
    .join('')
  const closeLabel = axis.end === 1440 ? '24' : shortTime(minToStr(axis.end))
  let html = `
    <div class="timeline-corner">Εργαζόμενος</div>
    <div class="timeline-hours-header">
      ${cells.map((c) => `<div class="timeline-hour-label" style="${cellStyle(c)}">${shortTime(minToStr(c.start))}</div>`).join('')}
      <div class="timeline-close-label">${closeLabel}</div>
    </div>
    <div class="timeline-legend">${closed ? '<b>Η επιχείρηση είναι κλειστή</b>' : ''}${timelineLegend()}</div>`

  let people = 0
  let totalHours = 0
  const shown = visibleEmployees([dateStr])
  shown.forEach((emp) => {
    const shift = data.shifts[`${emp.vat}_${dateStr}`]
    const working = isWorkingType(shift)
    let bars = ''

    // Part of the previous night that falls in this box (edited on its own day)
    const spill = closed ? [] : _visibleSpillover(getOvernightSpillover(emp.vat, dateStr), dateStr)
    spill.forEach((seg) => {
      bars += `<div class="timeline-spill" style="${_segStyle(segGeom(axis.start, seg.endMinutes, axis))}" title="${seg.title}"></div>`
    })

    let gapBadge = ''
    if (working) {
      people++
      const total = shiftTotalHours(shift)
      totalHours += total
      if (isWorkingType(data.shifts[`${emp.vat}_${plusDaysISO(dateStr, -1)}`])) {
        const gap = getGapToPrevShift(emp.vat, dateStr, shift.start)
        if (gap !== null && gap < 11) gapBadge = _violationBadge(gap, 'βάρδια')
      }
      const list = [{ start: shift.start, end: shift.end, slot: 1 }]
      if (shift.start2 && shift.end2) list.push({ start: shift.start2, end: shift.end2, slot: 2 })
      list.forEach((it, idx) => {
        const { start: sm, end: em } = _rangeMinutes(it.start, it.end)
        const geom = timelineGeom(sm, em, axis, closed)
        const inner = segmentsStyle(sm, em, axis)
        const segments = buildTimelineSegments(sm / 60, em / 60, emp.vat, dateStr)
        const label = (shift.locked ? '🔒 ' : '') + shortRange(it.start, it.end) + (idx === list.length - 1 ? ` · ${Math.round(total * 10) / 10}ω` : '')
        bars += `<div class="timeline-shift-bar${_segOutCls(geom)}"
          data-employee-id="${emp.vat}" data-date="${dateStr}"
          data-hours-start="${hoursStart}" data-hours-count="${hoursCount}" data-slot="${it.slot}"
          style="${_segStyle(geom)}" title="${it.start}–${it.end} — κλικ για επεξεργασία, σύρετε τα άκρα ή όλη τη μπάρα">
          <div class="timeline-segments" style="${inner}">${segments}</div>
          <div class="drag-handle left" data-handle="left"></div>
          <div class="time-label">${label}</div>
          <div class="drag-handle right" data-handle="right"></div>
        </div>`
      })
    } else if (isPaidOrUnpaidAbsence(shift)) {
      const cls = shift.type === 'ΑΔΚΑΝ' ? 'bar-leave' : isPaidAbsenceType(shift.type) ? 'bar-paid' : 'bar-unpaid'
      const run = timelineAbsenceRun(emp.vat, dateStr, shift.type)
      const range = run.from === run.to ? '' : ` (${_dayMonth(run.from)}–${_dayMonth(run.to)})`
      bars += `<div class="timeline-absence ${cls}${run.from < dateStr ? ' run-prev' : ''}${run.to > dateStr ? ' run-next' : ''}"><span class="bar-lbl">${escHtml(absenceLabel(shift.type))}${range}</span></div>`
    } else if (shift) {
      bars += `<div class="timeline-off">${shift.locked ? '🔒 ' : ''}${shift.type === 'AN' ? 'ΡΕΠΟ' : 'ΜΕ'}</div>`
    } else if (holidayNotRest(emp.vat, dateStr)) {
      bars += '<div class="timeline-off bar-holiday-lbl">ΑΡΓΙΑ</div>'
    }

    html += `<div class="timeline-employee-row" data-vat="${emp.vat}">
      <div class="timeline-employee-name${working ? '' : ' timeline-name-off'}">${_editMode ? `<button type="button" class="timeline-edit" title="Επεξεργασία" onclick="openShiftModal('${emp.vat}','${dateStr}')">${escHtml(employeeLabel(emp))} <span aria-hidden="true">✎</span></button>` : escHtml(employeeLabel(emp))}${gapBadge}${sundayDebtBadge(emp.vat, formatDate(currentWeekStart))}${holidayRestBadge(emp.vat, formatDate(currentWeekStart))}${sundayNote(emp.vat, dateStr)}</div>
      <div class="timeline-employee-hours timeline-clickable" onclick="timelineRowClick('${emp.vat}','${dateStr}')">${cellsHtml}${bars}</div>
    </div>`
  })

  if (!shown.length) {
    html += '<div class="timeline-employee-row"><div class="timeline-empty">Δεν υπάρχουν εργαζόμενοι</div></div>'
  }

  html += `<div class="staff-count-row">
    <div class="staff-count-label">${people} ${people === 1 ? 'άτομο' : 'άτομα'} · ${Math.round(totalHours * 10) / 10}ω</div>
    <div class="staff-count-cells">${hourlyStaff(dateStr, cells, axis, closed)
      .map((x, i) => `<div class="staff-count-cell ${x.cls}" style="${cellStyle(cells[i])}">${x.need ? `${x.have}/${x.need}` : x.have}</div>`)
      .join('')}</div>
  </div>`

  document.getElementById('timelineGrid').innerHTML = html

  // Attach drag handlers to shift bars
  initTimelineDragHandlers()
}

// Build colored segments for a timeline shift bar
// Classifies hours by daily thresholds: within / ye / yp / illegal
function buildTimelineSegments(startH, endH, employeeId, dateStr) {
  const totalDuration = endH - startH
  if (totalDuration <= 0) return ''

  // Calculate total worked hours for this employee on this day (across all segments)
  const shift = data.shifts[`${employeeId}_${dateStr}`]
  const dailyTotal = shift ? shiftTotalHours(shift) : totalDuration

  // Daily hour thresholds from payroll rules
  const yeThresh = getRule('dailyYeThreshold') || 8
  const ypThresh = getRule('dailyYpThreshold') || 9
  const illegalThresh = getRule('dailyIllegalThreshold') || 11

  // Assign category per 15-min step based on cumulative hours worked
  const colors = window.TIMELINE_COLORS || {}
  const blocks = []
  let h = startH
  const STEP = 0.25

  // Calculate hours already worked before this segment (for split shifts)
  let cumulBefore = 0
  if (shift && shift.start2 && shift.end2) {
    const s1 = parseInt(shift.start.split(':')[0]) + parseInt(shift.start.split(':')[1]) / 60
    let e1 = parseInt(shift.end.split(':')[0]) + parseInt(shift.end.split(':')[1]) / 60
    if (e1 <= s1) e1 += 24
    // If this segment is the second one, count the first segment's hours
    if (Math.abs(startH - s1) > 0.1) cumulBefore = e1 - s1
  }

  let cumul = cumulBefore

  while (h < endH) {
    let category
    if (cumul >= illegalThresh) category = 'illegal'
    else if (cumul >= ypThresh) category = 'yp'
    else if (cumul >= yeThresh) category = 'ye'
    else category = 'within'

    let blockEnd = h + STEP
    cumul += STEP
    while (blockEnd < endH) {
      let nextCat
      if (cumul >= illegalThresh) nextCat = 'illegal'
      else if (cumul >= ypThresh) nextCat = 'yp'
      else if (cumul >= yeThresh) nextCat = 'ye'
      else nextCat = 'within'

      if (nextCat !== category) break
      blockEnd += STEP
      cumul += STEP
    }
    blockEnd = Math.min(blockEnd, endH)

    const leftPct = ((h - startH) / totalDuration) * 100
    const widthPct = ((blockEnd - h) / totalDuration) * 100
    const bgColor = colors[category] || colors.within || 'linear-gradient(135deg, #4caf50, #388e3c)'

    blocks.push(
      `<div class="timeline-segment seg-${category}" style="left:${leftPct}%;width:${widthPct}%;background:${bgColor}"></div>`,
    )
    h = blockEnd
  }

  return blocks.join('')
}

// Colours are laid out on the full duration, so clipping cuts them in the right place
function segmentsStyle(sm, em, axis) {
  const visS = Math.max(sm, axis.start)
  const vis = Math.min(em, axis.end) - visS
  return vis > 0 ? `left:${((sm - visS) / vis) * 100}%;width:${((em - sm) / vis) * 100}%` : 'left:0;width:100%'
}

function timelineLegend() {
  const ye = getRule('dailyYeThreshold') || 8
  const yp = getRule('dailyYpThreshold') || 9
  const illegal = getRule('dailyIllegalThreshold') || 11
  return [
    ['within', `Εντός (≤${ye}ω)`],
    ['ye', `Υπερεργασία (${ye}–${yp}ω)`],
    ['yp', `Υπερωρίες (${yp}–${illegal}ω)`],
    ['illegal', `Παράνομη (>${illegal}ω)`],
  ]
    .map(([k, t]) => `<span class="timeline-legend-item legend-${k}"><i style="background:${(window.TIMELINE_COLORS || {})[k]}"></i>${t}</span>`)
    .join('')
}

// People per cell. Where people are required: the worst quarter of the cell against the
// requirement; slots past 24:00 belong to the next day. [{have, need, cls}]
function hourlyStaff(dateStr, cells, axis, closed) {
  const counts = cells.map(() => 0)
  const countIn = (start, end) =>
    cells.forEach((c, i) => {
      if (c.start < end && c.end > start) counts[i]++
    })
  data.employees.forEach((emp) => {
    const spill = closed ? [] : _visibleSpillover(getOvernightSpillover(emp.vat, dateStr), dateStr)
    spill.forEach((s) => countIn(axis.start, s.endMinutes))
    const shift = data.shifts[`${emp.vat}_${dateStr}`]
    if (isWorkingType(shift)) shiftIntervalsMinutes(shift).forEach((i) => countIn(i.start, i.end))
  })
  const dayCov = [dateStr, plusDaysISO(dateStr, 1)].map((ds) => ({ cov: coverageForDate(ds), req: requiredForDate(ds) }))
  return cells.map((c, n) => {
    let worst = null
    for (let i = Math.floor(c.start / SLOT_MIN); i < Math.ceil(c.end / SLOT_MIN); i++) {
      const { cov, req } = dayCov[i >= DAY_SLOTS ? 1 : 0]
      const have = cov[i % DAY_SLOTS]
      const need = req[i % DAY_SLOTS]
      if (need && (!worst || have - need < worst.have - worst.need)) worst = { have, need }
    }
    if (worst) return { ...worst, cls: worst.have < worst.need ? 'low' : 'good' }
    const cls = counts[n] === 0 ? (closed ? '' : 'low') : counts[n] <= 2 ? 'medium' : 'good'
    return { have: counts[n], need: 0, cls }
  })
}

// Same axis as the week grid. A closed day still needs a scale, so it gets 0–24.
function timelineAxis(dateStr) {
  const a = dayAxis(dateStr)
  return { axis: { start: a.start, end: a.end }, closed: !!a.closed }
}

// Hour columns: whole hours, except partial ones at the edges (e.g. opening 08:30)
function timelineCells(axis) {
  const out = []
  for (let m = axis.start; m < axis.end; ) {
    const end = Math.min((Math.floor(m / 60) + 1) * 60, axis.end)
    out.push({ start: m, end })
    m = end
  }
  return out
}

function timelineGeom(sm, em, axis, closed) {
  const g = segGeom(sm, em, axis)
  return closed ? { ...g, outL: true, outR: true } : g
}

// Labels wider than their bar move next to it. bar._label keeps it reachable while dragging.
function moveTimelineLabels() {
  document.querySelectorAll('#timelineGrid .timeline-shift-bar').forEach((bar) => {
    const lbl = bar.querySelector('.time-label')
    if (!lbl || !bar.clientWidth || lbl.offsetWidth <= bar.clientWidth - 2) return
    const box = bar.parentElement
    const right = box.clientWidth - bar.offsetLeft - bar.offsetWidth
    bar._label = lbl
    lbl.classList.add('time-label-out')
    if (right >= bar.offsetLeft) lbl.style.left = `${bar.offsetLeft + bar.offsetWidth + 4}px`
    else lbl.style.right = `${right + bar.offsetWidth + 4}px`
    box.appendChild(lbl)
  })
}

// First and last day of the consecutive same-type absence around dateStr
function timelineAbsenceRun(vat, dateStr, type) {
  const walk = (dir) => {
    let d = dateStr
    while (data.shifts[`${vat}_${plusDaysISO(d, dir)}`]?.type === type) d = plusDaysISO(d, dir)
    return d
  }
  return { from: walk(-1), to: walk(1) }
}

function _dayMonth(ds) {
  return `${Number(ds.slice(8))}/${Number(ds.slice(5, 7))}`
}

// A click opens the full shift form; the click that ends a drag does not
let _timelineDragged = false

function timelineRowClick(vat, dateStr) {
  if (_editMode && !_timelineDragged) openShiftModal(vat, dateStr)
}

// Timeline drag functionality
let dragState = null

function initTimelineDragHandlers() {
  const shiftBars = document.querySelectorAll('.timeline-shift-bar[data-employee-id]')

  shiftBars.forEach((bar) => {
    bar.addEventListener('mousedown', handleShiftBarMouseDown)
  })
}

// Bars of the day popup and of the week grid (.seg-drag)
function handleShiftBarMouseDown(e) {
  if (!_editMode) return
  const bar = e.target.closest('.timeline-shift-bar, .seg-drag')
  if (!bar || e.button) return

  const handle = e.target.dataset.handle
  const container = bar.parentElement
  const containerRect = container.getBoundingClientRect()

  const employeeId = String(bar.dataset.employeeId)
  const dateStr = bar.dataset.date
  const hoursStart = parseFloat(bar.dataset.hoursStart)
  const hoursCount = parseFloat(bar.dataset.hoursCount)
  const slot = Number(bar.dataset.slot || 1)

  const shift = data.shifts[`${employeeId}_${dateStr}`]
  if (!shift) return

  const initialStart = slot === 2 ? shift.start2 : shift.start
  const initialEnd = slot === 2 ? shift.end2 : shift.end
  if (!initialStart || !initialEnd) return

  bar.classList.add('dragging')

  dragState = {
    bar,
    container,
    containerRect,
    handle, // 'left', 'right', or undefined (move whole bar)
    employeeId,
    dateStr,
    hoursStart,
    hoursCount,
    slot,
    initialStart,
    initialEnd,
    startX: e.clientX,
    startY: e.clientY,
    cell: bar.closest('#scheduleTable td.day-cell'), // null in the day popup
  }

  e.preventDefault()
  document.addEventListener('keydown', _dragEscape)
  document.addEventListener('mousemove', handleShiftBarMouseMove)
  document.addEventListener('mouseup', handleShiftBarMouseUp, { once: true })
}

// ─── Carrying a shift to another day or employee (week grid) ──────────────

// Moves, swaps or copies a shift: {vat, dateStr} → {vat, dateStr}. All or nothing.
// '' = done, text = why not, null = the user said no.
function moveShift(from, to, copy = false) {
  const kFrom = `${from.vat}_${from.dateStr}`
  const kTo = `${to.vat}_${to.dateStr}`
  const emp = data.employees.find((e) => String(e.vat) === String(to.vat))
  const a = data.shifts[kFrom]
  const b = data.shifts[kTo]
  if (!emp || !isWorkingType(a) || kFrom === kTo) return null
  if (!isEmployed(emp, to.dateStr)) return 'Ο εργαζόμενος έχει αποχωρήσει.'
  if (isPaidOrUnpaidAbsence(b)) return `Υπάρχει άδεια: ${absenceLabel(b.type)}.`
  const next = { ...data.shifts, [kTo]: { ...a } }
  if (copy) delete next[kTo].locked
  else if (b) next[kFrom] = { ...b }
  else delete next[kFrom]
  const changed = (copy ? [to] : [to, from]).filter((c) => isWorkingType(next[`${c.vat}_${c.dateStr}`]))
  const saved = data.shifts
  data.shifts = next // the rest rules look at both cells as they will be
  try {
    for (const c of changed) {
      const s = next[`${c.vat}_${c.dateStr}`]
      const chk = [validate11hRestBetweenDays(c.vat, c.dateStr, s), validate24hRestInAny7Days(c.vat, c.dateStr, s)].find((x) => !x.ok)
      if (chk) return chk.msg
    }
  } finally {
    data.shifts = saved
  }
  if (copy && isWorkingType(b) && !confirm('Το κελί έχει ήδη βάρδια. Να αντικατασταθεί;')) return null
  if (!confirmPlanning(changed.map((c) => ({ ...c, shift: next[`${c.vat}_${c.dateStr}`] })))) return null
  data.shifts = next
  return ''
}

function _liftsBar(e) {
  const { cell, handle, startY } = dragState
  // The hand must really go up or down: the row itself may still be moving
  if (!cell || handle || Math.abs(e.clientY - startY) < 15) return false
  const r = cell.getBoundingClientRect()
  return e.clientY < r.top - 6 || e.clientY > r.bottom + 6
}

function _carryMove(e) {
  const st = dragState
  if (!st.lifted) {
    st.lifted = true
    _timelineDragged = true
    st.bar.classList.remove('dragging', 'at-wall')
    const shift = data.shifts[`${st.employeeId}_${st.dateStr}`]
    st.ghost = document.createElement('div')
    st.ghost.className = 'carry-ghost'
    st.ghost.textContent = shortRange(shift.start, shift.end) + (shift.start2 ? ` + ${shortRange(shift.start2, shift.end2)}` : '')
    st.cell.classList.add('carry-from')
    document.body.appendChild(st.ghost)
  }
  st.ghost.style.left = `${e.clientX}px`
  st.ghost.style.top = `${e.clientY}px`
  st.ghost.classList.toggle('carry-copy', e.ctrlKey || e.metaKey)
  document.querySelectorAll('.carry-to, .carry-no').forEach((x) => x.classList.remove('carry-to', 'carry-no'))
  const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('#scheduleTable td.day-cell')
  st.target = cell && cell !== st.cell ? cell : null
  if (!st.target) return
  const { vat, date } = st.target.dataset
  const emp = data.employees.find((x) => String(x.vat) === vat)
  const no = !emp || !isEmployed(emp, date) || isPaidOrUnpaidAbsence(data.shifts[`${vat}_${date}`])
  st.target.classList.add(no ? 'carry-no' : 'carry-to')
}

function _endDrag() {
  const st = dragState
  dragState = null
  document.removeEventListener('keydown', _dragEscape)
  document.removeEventListener('mousemove', handleShiftBarMouseMove)
  document.removeEventListener('mouseup', handleShiftBarMouseUp)
  st?.ghost?.remove()
  document.querySelectorAll('.carry-to, .carry-no, .carry-from').forEach((x) => x.classList.remove('carry-to', 'carry-no', 'carry-from'))
  return st
}

function _carryDrop(e) {
  const st = _endDrag()
  setTimeout(() => (_timelineDragged = false))
  if (st.target) {
    const { vat, date } = st.target.dataset
    const r = moveShift({ vat: st.employeeId, dateStr: st.dateStr }, { vat, dateStr: date }, e.ctrlKey || e.metaKey)
    if (r) alert(r)
    if (r === '') saveData()
  }
  renderAll()
}

function _dragEscape(e) {
  if (e.key !== 'Escape' || !dragState) return
  _endDrag()
  // The button is still down: the click of its release must not open the form
  _timelineDragged = true
  document.addEventListener('mouseup', () => setTimeout(() => (_timelineDragged = false)), { once: true })
  renderAll()
}

// A dragged bar stops at opening and closing like a car at a wall. One that is already
// outside may stay there or come in, but goes no further out. Hours, not minutes.
function stopAtWalls(start, end, handle, axis, initialStart, initialEnd) {
  const r = _rangeMinutes(initialStart, initialEnd)
  const lo = Math.min(axis.start, r.start) / 60
  const hi = Math.max(axis.end, r.end) / 60
  if (handle === 'left') return { start: Math.max(start, lo), end, hit: start < lo }
  if (handle === 'right') return { start, end: Math.min(end, hi), hit: end > hi }
  const shift = start < lo ? lo - start : end > hi ? hi - end : 0
  return { start: start + shift, end: end + shift, hit: shift !== 0 }
}

function handleShiftBarMouseMove(e) {
  if (!dragState) return

  const { bar, containerRect, handle, hoursCount, initialStart, initialEnd, startX } = dragState

  // Out of its row, up or down: the bar is lifted and can go to any cell
  if (dragState.lifted || _liftsBar(e)) return _carryMove(e)

  // Calculate position relative to container
  const deltaX = e.clientX - startX
  if (!_timelineDragged && Math.abs(deltaX) < 4) return // a click, not a drag
  _timelineDragged = true
  const containerWidth = containerRect.width
  const deltaHours = (deltaX / containerWidth) * hoursCount

  // Parse initial times (handle overnight by using effective end)
  const [startH, startM] = initialStart.split(':').map(Number)
  const [endH, endM] = initialEnd.split(':').map(Number)
  let newStartHour = startH + startM / 60
  let newEndHour = endH + endM / 60
  // If overnight shift, make end > start for continuous positioning
  if (newEndHour <= newStartHour) newEndHour += 24

  if (handle === 'left') {
    // Resize from left (change start time)
    newStartHour += deltaHours
    newStartHour = Math.max(0, newEndHour - 23.75, Math.min(newStartHour, newEndHour - 0.25, 23.75))
  } else if (handle === 'right') {
    // Resize from right (change end time)
    newEndHour += deltaHours
    newEndHour = Math.max(newStartHour + 0.25, Math.min(newEndHour, newStartHour + 23.75))
  } else {
    // Move whole bar
    const duration = newEndHour - newStartHour
    newStartHour += deltaHours
    newEndHour = newStartHour + duration
  }

  // Round to quarter hours, then stop at the edges of the box
  const { axis, closed } = timelineAxis(dragState.dateStr)
  const wall = stopAtWalls(roundToQuarter(newStartHour), roundToQuarter(newEndHour), handle, axis, initialStart, initialEnd)
  newStartHour = wall.start
  newEndHour = wall.end
  bar.classList.toggle('at-wall', wall.hit)

  // Update bar position visually
  const geom = timelineGeom(newStartHour * 60, newEndHour * 60, axis, closed)
  bar.style.left = `${geom.left}%`
  bar.style.width = `${geom.width}%`
  bar.classList.toggle('seg-out-l', geom.outL)
  bar.classList.toggle('seg-out-r', geom.outR)

  // Update time label
  const newStartStr = formatTimeFromHours(newStartHour)
  const newEndStr = formatTimeFromHours(newEndHour)
  const label = bar._label || bar.querySelector('.time-label, .seg-lbl')
  if (label) {
    label.textContent = shortRange(newStartStr, newEndStr)
  }

  // Store for mouseup
  dragState.newStart = newStartStr
  dragState.newEnd = newEndStr
}

function handleShiftBarMouseUp(e) {
  if (!dragState) return

  if (dragState.lifted) return _carryDrop(e)
  const { bar, employeeId, dateStr, slot, newStart, newEnd } = dragState
  document.removeEventListener('keydown', _dragEscape)
  setTimeout(() => (_timelineDragged = false)) // after the click event of this mouseup
  bar.classList.remove('dragging', 'at-wall')

  // Save the changes if there were any
  if (newStart && newEnd) {
    const key = `${employeeId}_${dateStr}`
    const next = { ...(data.shifts[key] || {}) }
    if (slot === 2) {
      next.start2 = newStart
      next.end2 = newEnd
    } else {
      next.start = newStart
      next.end = newEnd
    }

    // keep minimum 3-hour gap between split shifts
    if (next.start2 && next.end2) {
      const gap = toMinutes(next.start2) - toMinutes(next.end)
      if (gap < 180) {
        alert('Το κενό μεταξύ των 2 βαρδιών πρέπει να είναι τουλάχιστον 3 ώρες')
      } else {
        // Validate maximum shift hours
        const maxShiftHours = window.MAX_SHIFT_HOURS || 13
        const duration1 =
          (toMinutes(next.end) -
            toMinutes(next.start) +
            (toMinutes(next.end) < toMinutes(next.start) ? 1440 : 0)) /
          60
        const duration2 =
          (toMinutes(next.end2) -
            toMinutes(next.start2) +
            (toMinutes(next.end2) < toMinutes(next.start2) ? 1440 : 0)) /
          60
        const totalShiftHours = duration1 + duration2
        if (totalShiftHours > maxShiftHours) {
          alert(
            `Οι ώρες βάρδιας δεν μπορούν να υπερβαίνουν τις ${maxShiftHours} ώρες (συνολικά: ${totalShiftHours.toFixed(2)}h)`,
          )
        } else {
          const restChk = validate11hRestBetweenDays(employeeId, dateStr, next)
          if (!restChk.ok) alert(restChk.msg)
          else {
            const weeklyRestChk = validate24hRestInAny7Days(employeeId, dateStr, next)
            if (!weeklyRestChk.ok) alert(weeklyRestChk.msg)
            else if (confirmPlanning([{ vat: employeeId, dateStr, shift: next }])) {
              data.shifts[key] = next
              saveData()
            }
          }
        }
      }
    } else {
      // Validate maximum shift hours for single shift
      const maxShiftHours = window.MAX_SHIFT_HOURS || 13
      const duration =
        (toMinutes(next.end) -
          toMinutes(next.start) +
          (toMinutes(next.end) < toMinutes(next.start) ? 1440 : 0)) /
        60
      if (duration > maxShiftHours) {
        alert(
          `Οι ώρες βάρδιας δεν μπορούν να υπερβαίνουν τις ${maxShiftHours} ώρες (συνολικά: ${duration.toFixed(2)}h)`,
        )
      } else {
        const restChk = validate11hRestBetweenDays(employeeId, dateStr, next)
        if (!restChk.ok) alert(restChk.msg)
        else {
          const weeklyRestChk = validate24hRestInAny7Days(employeeId, dateStr, next)
          if (!weeklyRestChk.ok) alert(weeklyRestChk.msg)
          else if (confirmPlanning([{ vat: employeeId, dateStr, shift: next }])) {
            data.shifts[key] = next
            saveData()
          }
        }
      }
    }

    renderTimeline()
    renderSchedule()
    // updateSummary()
  }

  dragState = null
  document.removeEventListener('mousemove', handleShiftBarMouseMove)
  document.removeEventListener('mouseup', handleShiftBarMouseUp)
}
