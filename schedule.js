function renderCompanyName() {
  const el = document.getElementById('companyName')
  if (!el) return
  const name = String(data.companyName || '').trim()
  el.textContent = name || 'Προσθέστε όνομα εταιρείας…'
  el.classList.toggle('company-name-placeholder', !name)
}

function editCompanyName() {
  const el = document.getElementById('companyName')
  if (!el) return
  const current = String(data.companyName || '').trim()
  const input = document.createElement('input')
  input.type = 'text'
  input.value = current
  input.className = 'company-name-input'
  input.placeholder = 'Όνομα εταιρείας'
  input.maxLength = 100
  el.replaceWith(input)
  input.focus()
  input.select()
  const commit = () => {
    data.companyName = input.value.trim()
    saveData()
    const span = document.createElement('span')
    span.id = 'companyName'
    span.className = 'company-name'
    span.onclick = editCompanyName
    input.replaceWith(span)
    renderCompanyName()
  }
  input.addEventListener('blur', commit)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      input.blur()
    }
    if (e.key === 'Escape') {
      input.value = current
      input.blur()
    }
  })
}


function ensureRestShiftsForWeek(weekStart) {
  const ws = new Date(weekStart)
  data.employees.forEach((emp) => {
    for (let i = 0; i < 7; i++) {
      const d = new Date(ws)
      d.setDate(d.getDate() + i)
      const key = `${emp.vat}_${formatDate(d)}`
      if (data.shifts[key]) continue
      if (!isEmployed(emp, formatDate(d))) continue
      if (specialSunday(formatDate(d))) continue // open Sunday: decided by hand or by the generator
      if (getRestDaysForEmployee(emp.vat).includes(i)) data.shifts[key] = { type: 'AN' }
    }
  })
}

function copyPreviousWeekToCurrentWeek() {
  if (!confirm('Να αντιγραφούν τα δεδομένα της προηγούμενης εβδομάδας στην τρέχουσα;')) return

  const currentWeekKey = formatDate(currentWeekStart)
  const prevWeekStart = new Date(currentWeekStart)
  prevWeekStart.setDate(prevWeekStart.getDate() - 7)
  const prevWeekKey = formatDate(prevWeekStart)

  // weekHolidays for the current week are intentionally NOT copied: they are
  // auto-detected per week (Greek national holidays differ week to week).

  // Leave belongs to its own dates: the current week's stays, the previous week's is not
  // copied and leaves the cell as it is
  const onLeave = (vat, ds) => isPaidOrUnpaidAbsence(data.shifts[`${vat}_${ds}`])

  const copied = []
  ;(data.employees || []).forEach((emp) => {
    for (let i = 0; i < 7; i++) {
      const shift = data.shifts[`${emp.vat}_${plusDaysISO(prevWeekKey, i)}`]
      const ds = plusDaysISO(currentWeekKey, i)
      if (shift && isEmployed(emp, ds) && !isPaidOrUnpaidAbsence(shift) && !onLeave(emp.vat, ds)) copied.push({ vat: emp.vat, dateStr: ds, shift })
    }
  })
  if (!confirmPlanning(copied)) return

  // copy daily shifts (Mon..Sun) for each employee
  ;(data.employees || []).forEach((emp) => {
    for (let i = 0; i < 7; i++) {
      const srcDate = new Date(prevWeekStart)
      srcDate.setDate(srcDate.getDate() + i)
      const dstDate = new Date(currentWeekStart)
      dstDate.setDate(dstDate.getDate() + i)

      if (onLeave(emp.vat, formatDate(dstDate)) || onLeave(emp.vat, formatDate(srcDate))) continue

      const srcKey = `${emp.vat}_${formatDate(srcDate)}`
      const dstKey = `${emp.vat}_${formatDate(dstDate)}`

      // Not after the employee left; a lock belongs to its own week
      if (data.shifts[srcKey] && isEmployed(emp, formatDate(dstDate))) {
        data.shifts[dstKey] = JSON.parse(JSON.stringify(data.shifts[srcKey]))
        delete data.shifts[dstKey].locked
      }
      else delete data.shifts[dstKey]
    }
  })

  ensureRestShiftsForWeek(currentWeekStart)
  saveData()
  renderAll()
}
