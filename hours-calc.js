// "HH:MM" → minutes, null when it is not a time
function toMinutes(t) {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function roundToQuarter(hours) {
  return Math.round(hours * 4) / 4
}

function formatTimeFromHours(hours) {
  const h = Math.floor(hours) % 24
  const m = Math.round((hours - Math.floor(hours)) * 60)
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`
}

function calculateWeekHours(employeeId, weekStart) {
  let total = 0
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(weekStart)
    dayDate.setDate(dayDate.getDate() + i)
    const shift = data.shifts[`${employeeId}_${formatDate(dayDate)}`]
    if (isWorkingType(shift)) total += shiftTotalHours(shift)
  }
  return Math.round(total * 100) / 100
}

function calculateShiftHours(start, end) {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  const startMin = sh * 60 + sm
  let endMin = eh * 60 + em
  if (endMin <= startMin) endMin += 24 * 60
  const hours = (endMin - startMin) / 60
  return Math.round(hours * 100) / 100
}

// ─── Summary calculations ──────────────────────────────────────────────────
