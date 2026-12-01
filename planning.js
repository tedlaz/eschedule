// planning.js — business hours, availability, staffing demand and
// the weekly generator. No DOM access here (except confirm); UI is in planning-ui.js.

const DAY_MIN = 1440
const SLOT_MIN = 15
const DAY_SLOTS = DAY_MIN / SLOT_MIN

// ─── State normalisation (used by load, save and import) ──────────────────

function _validRange(r) {
  return r && isValidTime24h(String(r.start)) && isValidTime24h(String(r.end))
}

function _validDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))
}

function _isSunday(s) {
  return _validDate(s) && parseISODateLocal(s).getDay() === 0
}

function _normalizeHours(hours) {
  const out = {}
  for (let i = 0; i < 7; i++) {
    const h = hours?.[i]
    out[i] =
      h && isValidTime24h(String(h.open)) && isValidTime24h(String(h.close)) ? { open: h.open, close: h.close } : null
  }
  return out
}

function normalizePlanning(p) {
  const src = p || {}
  const out = {
    periods: (Array.isArray(src.periods) ? src.periods : [])
      .filter((x) => x && _validDate(x.from) && _validDate(x.to) && x.from <= x.to)
      .map((x) => ({ name: String(x.name || ''), from: x.from, to: x.to, hours: _normalizeHours(x.hours) })),
    closedOnHolidays: src.closedOnHolidays !== false,
    demand: (Array.isArray(src.demand) ? src.demand : [])
      .filter((d) => _validRange(d) && Array.isArray(d.days) && Number(d.min) > 0)
      .map((d) => {
        const c = { days: d.days.map(Number).filter((n) => n >= 0 && n <= 6), start: d.start, end: d.end, min: Math.floor(Number(d.min)) }
        if (_validDate(d.from)) c.from = d.from
        if (_validDate(d.to)) c.to = d.to
        return c
      }),
  }
  // Sundays on which the shop may open; one entry per date
  const sundays = new Map()
  ;(Array.isArray(src.specialSundays) ? src.specialSundays : []).forEach((x) => {
    if (!x || !_isSunday(x.date) || !isValidTime24h(String(x.open)) || !isValidTime24h(String(x.close))) return
    sundays.set(x.date, { date: x.date, open: x.open, close: x.close, min: Math.max(0, Math.floor(Number(x.min) || 0)), ...(x.staff === 'min' ? { staff: 'min' } : {}) })
  })
  out.specialSundays = [...sundays.values()].sort((a, b) => a.date.localeCompare(b.date))
  // Weekdays (Mon–Sat) on which a rotating rest may fall; absent = no rotation
  const rotating = Array.isArray(src.rotatingRest) ? [0, 1, 2, 3, 4, 5].filter((d) => src.rotatingRest.includes(d)) : []
  if (rotating.length) out.rotatingRest = rotating
  if (src.hours) out.hours = _normalizeHours(src.hours)
  return out
}

// Optional planning fields of an employee. Absent fields stay absent (= old behaviour).
function employeePlanningFields(e) {
  const out = {}
  if (e.noOpenSundays === true) out.noOpenSundays = true
  if (_validDate(e.leftOn)) out.leftOn = e.leftOn
  const group = String(e.coverGroup || '').trim()
  if (group) out.coverGroup = group
  if (_validDate(e.rotateFrom)) out.rotateFrom = e.rotateFrom
  if (Array.isArray(e.restDays)) out.restDays = e.restDays.map(Number).filter((n) => n >= 0 && n <= 6)
  if (e.availability && typeof e.availability === 'object') {
    const a = {}
    for (let i = 0; i < 7; i++) {
      const v = e.availability[i]
      if (v === null) a[i] = null
      else if (_validRange(v)) a[i] = { start: v.start, end: v.end }
    }
    if (Object.keys(a).length) out.availability = a
  }
  return out
}

function isPaidOrUnpaidAbsence(shift) {
  return !!shift && !isWorkingType(shift) && !isNonWorkingType(shift) && shift.type !== 'AN'
}

// ─── Who is here ──────────────────────────────────────────────────────────

// leftOn = last day of work
function isEmployed(emp, dateStr) {
  return !emp?.leftOn || dateStr <= emp.leftOn
}

// Employees to show for these days: the ones employed, or with something written
function visibleEmployees(dates) {
  const has = (e, ds) => {
    const s = data.shifts[`${e.vat}_${ds}`]
    return isWorkingType(s) || isPaidOrUnpaidAbsence(s)
  }
  return data.employees.filter((e) => dates.some((ds) => isEmployed(e, ds) || has(e, ds)))
}

// ─── Business hours & availability ────────────────────────────────────────

function _dowOf(dateStr) {
  return (parseISODateLocal(dateStr).getDay() + 6) % 7
}

function _rangeMinutes(start, end) {
  const s = toMinutes(start)
  let e = toMinutes(end)
  if (e <= s) e += DAY_MIN
  return { start: s, end: e }
}

function _periodFor(dateStr) {
  return (data.planning?.periods || []).find((p) => dateStr >= p.from && dateStr <= p.to)
}

// undefined = no business hours configured, null = closed, else {start,end} in minutes
function getOpenInterval(dateStr) {
  const pl = data.planning
  if (!pl?.hours) return undefined
  const special = specialSunday(dateStr)
  if (special) return _rangeMinutes(special.open, special.close)
  const period = _periodFor(dateStr)
  // A single-date period is an explicit decision, so it also overrides holiday closing
  const explicit = period && period.from === period.to
  if (pl.closedOnHolidays && !explicit && isDateHoliday(parseISODateLocal(dateStr))) return null
  const h = (period ? period.hours : pl.hours)[_dowOf(dateStr)]
  return h ? _rangeMinutes(h.open, h.close) : null
}

// Opening intervals around dateStr, merged, relative to its midnight
// (so a night shift in a 24h business is continuous).
function _openAround(dateStr) {
  const merged = []
  for (const off of [-1, 0, 1]) {
    const o = getOpenInterval(plusDaysISO(dateStr, off))
    if (!o) continue
    const it = { start: o.start + off * DAY_MIN, end: o.end + off * DAY_MIN }
    const last = merged[merged.length - 1]
    if (last && it.start <= last.end) last.end = Math.max(last.end, it.end)
    else merged.push(it)
  }
  return merged
}

function outsideHours(shift, dateStr) {
  if (!isWorkingType(shift) || !data.planning?.hours) return false
  const open = _openAround(dateStr)
  return shiftIntervalsMinutes(shift).some((s) => !open.some((o) => s.start >= o.start && s.end <= o.end))
}

function outsideAvailability(emp, shift, dateStr) {
  if (!isWorkingType(shift)) return false
  const special = !!specialSunday(dateStr)
  if (special && emp?.noOpenSundays) return true
  if (!emp?.availability) return false
  const a = emp.availability[_dowOf(dateStr)]
  if (a === undefined) return false
  // "Not on Sundays" describes the normal week; open Sundays have their own setting
  if (a === null) return !special
  const r = _rangeMinutes(a.start, a.end)
  return shiftIntervalsMinutes(shift).some((s) => s.start < r.start || s.end > r.end)
}

function shiftPlanningProblems(vat, dateStr, shift) {
  const out = []
  if (outsideHours(shift, dateStr)) {
    const o = getOpenInterval(dateStr)
    out.push(o ? `Εκτός ωραρίου (${_hhmm(o.start)}–${_hhmm(o.end)})` : 'Η επιχείρηση είναι κλειστή')
  }
  const emp = data.employees.find((e) => String(e.vat) === String(vat))
  if (outsideAvailability(emp, shift, dateStr)) out.push('Εκτός διαθεσιμότητας εργαζομένου')
  if (isWorkingType(shift) && !isEmployed(emp, dateStr)) out.push('Ο εργαζόμενος έχει αποχωρήσει')
  return out
}

// ─── Special Sundays ──────────────────────────────────────────────────────
// Work on them is outside the week's own schedule (days and 24h rest). More than
// SUNDAY_FREE_HOURS gives the employee one extra rest day in the following week.
const SUNDAY_FREE_HOURS = 5

function specialSunday(dateStr) {
  return (data.planning?.specialSundays || []).find((x) => x.date === dateStr)
}

// A public holiday that may not serve as the employee's rest day. Sunday always counts
// as rest, and so does a holiday falling on their fixed rest day or on a weekday the
// shop is always closed.
function holidayNotRest(vat, dateStr) {
  const dow = _dowOf(dateStr)
  if (dow === 6 || !isDateHoliday(parseISODateLocal(dateStr))) return false
  if (getRestDaysForEmployee(vat).includes(dow)) return false
  if (!isEmployed(data.employees.find((e) => String(e.vat) === String(vat)), dateStr)) return false
  const pl = data.planning
  if (!pl?.hours) return true
  const period = _periodFor(dateStr)
  return !!(period && period.from !== period.to ? period.hours : pl.hours)[dow]
}

// Weeks with holidays: the rest days must fall on other days.
// null = no such holiday, else {holidays, used, allowed, scheduled, missing}
function holidayRestStatus(vat, monday, shifts = data.shifts) {
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => plusDaysISO(monday, d))
  const holidays = days.filter((ds) => holidayNotRest(vat, ds))
  if (!holidays.length) return null
  const emp = data.employees.find((e) => String(e.vat) === String(vat))
  // Part-timers: a holiday may fall on a non-work day, but the two rests are still due
  const allowed = Math.max(5, Number(emp?.weekWorkingDays || 5))
  const used = _usedWeekDays(vat, monday, shifts)
  const scheduled = days.some((ds) => !specialSunday(ds) && isWorkingType(shifts[`${vat}_${ds}`]))
  return { holidays, used, allowed, scheduled, missing: scheduled ? Math.max(0, used - allowed) : 0 }
}

function holidayRestText(h) {
  const list = h.holidays.map((ds) => `${Number(ds.slice(8))}/${Number(ds.slice(5, 7))}`).join(', ')
  return `Η αργία (${list}) δεν μετρά ως ρεπό: ${h.missing === 1 ? 'λείπει 1 ρεπό' : `λείπουν ${h.missing} ρεπό`} σε άλλη μέρα της εβδομάδας`
}

// Days of the week taken by work, absence or a holiday that is not rest (special Sunday excluded)
function _usedWeekDays(vat, monday, shifts) {
  let used = 0
  for (let d = 0; d < 7; d++) {
    const ds = plusDaysISO(monday, d)
    if (specialSunday(ds)) continue
    const s = shifts[`${vat}_${ds}`]
    if (isWorkingType(s) || isPaidOrUnpaidAbsence(s) || holidayNotRest(vat, ds)) used++
  }
  return used
}

// Extra rest owed in the week of monday because of the Sunday right before it.
// null = nothing owed, else {sunday, hours, used, allowed, scheduled, ok}
function sundayRestDebt(vat, monday, shifts = data.shifts) {
  const sunday = plusDaysISO(monday, -1)
  if (!specialSunday(sunday)) return null
  const hours = shiftTotalHours(shifts[`${vat}_${sunday}`])
  if (hours <= SUNDAY_FREE_HOURS) return null
  const emp = data.employees.find((e) => String(e.vat) === String(vat))
  const allowed = Math.max(0, Number(emp?.weekWorkingDays || 5) - 1)
  const used = _usedWeekDays(vat, monday, shifts)
  const scheduled = [0, 1, 2, 3, 4, 5, 6].some((d) => isWorkingType(shifts[`${vat}_${plusDaysISO(monday, d)}`]))
  return { sunday, hours, used, allowed, scheduled, ok: used <= allowed }
}

function sundayDebtText(d) {
  return `Κυριακή ${d.sunday}: ${d.hours} ώρες (πάνω από ${SUNDAY_FREE_HOURS}) → ένα επιπλέον ρεπό την επόμενη εβδομάδα: έως ${d.allowed} ημέρες, έχει ${d.used}`
}

// Employees who owe/miss the extra rest after the given changes, each week once
function _sundayDebtLines(items) {
  const after = { ...data.shifts }
  items.forEach(({ vat, dateStr, shift }) => (after[`${vat}_${dateStr}`] = shift))
  const lines = []
  const seen = new Set()
  items.forEach(({ vat, dateStr, shift }) => {
    if (!isWorkingType(shift) && !isPaidOrUnpaidAbsence(shift)) return
    // A special Sunday affects the next week, any other day affects its own
    const own = !!specialSunday(dateStr)
    const monday = own ? plusDaysISO(dateStr, 1) : getWeekKeyFromDateStr(dateStr)
    const id = `${vat}_${monday}`
    if (seen.has(id)) return
    seen.add(id)
    const hol = own ? null : holidayRestStatus(vat, monday, after)
    if (hol?.missing) {
      const e = data.employees.find((x) => String(x.vat) === String(vat))
      lines.push(`${employeeLabel(e) || vat}: ${holidayRestText(hol)}`)
    }
    const d = sundayRestDebt(vat, monday, after)
    if (!d || (!own && d.ok)) return
    const emp = data.employees.find((e) => String(e.vat) === String(vat))
    lines.push(`${employeeLabel(emp) || vat}: ${sundayDebtText(d)}`)
  })
  return lines
}

// One question per user action. items: [{vat, dateStr, shift}]
function confirmPlanning(items) {
  const lines = []
  items.forEach(({ vat, dateStr, shift }) => {
    const p = shiftPlanningProblems(vat, dateStr, shift)
    if (!p.length) return
    const emp = data.employees.find((e) => String(e.vat) === String(vat))
    lines.push(`${employeeLabel(emp) || vat} ${dateStr}: ${p.join(', ')}`)
  })
  lines.push(..._sundayDebtLines(items))
  if (!lines.length) return true
  const more = lines.length > 8 ? `\n… και ${lines.length - 8} ακόμη` : ''
  return confirm(`Προσοχή:\n${lines.slice(0, 8).join('\n')}${more}\n\nΝα συνεχίσω;`)
}

function _hhmm(min) {
  const m = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// ─── Staffing: presence and demand per 15' slot ───────────────────────────

// On-site intervals only: telework does not staff the shop
function _onsiteIntervals(shift) {
  if (!isWorkingType(shift)) return []
  const out = []
  if (shift.type === 'ΕΡΓ') out.push(_rangeMinutes(shift.start, shift.end))
  if (shift.start2 && shift.end2 && (shift.type2 || shift.type) === 'ΕΡΓ')
    out.push(_rangeMinutes(shift.start2, shift.end2))
  return out
}

// Adds n to every slot of arr that the interval covers completely
function _addInterval(arr, start, end, n) {
  const a = Math.max(0, Math.ceil(start / SLOT_MIN))
  const b = Math.min(arr.length, Math.floor(end / SLOT_MIN))
  for (let i = a; i < b; i++) arr[i] += n
}

function coverageForDate(dateStr, shifts = data.shifts) {
  const arr = new Array(DAY_SLOTS).fill(0)
  const prev = plusDaysISO(dateStr, -1)
  data.employees.forEach((emp) => {
    _onsiteIntervals(shifts[`${emp.vat}_${dateStr}`]).forEach((i) => _addInterval(arr, i.start, i.end, 1))
    _onsiteIntervals(shifts[`${emp.vat}_${prev}`]).forEach((i) =>
      _addInterval(arr, i.start - DAY_MIN, i.end - DAY_MIN, 1),
    )
  })
  return arr
}

function requiredForDate(dateStr) {
  const arr = new Array(DAY_SLOTS).fill(0)
  for (const off of [-1, 0]) {
    const ds = plusDaysISO(dateStr, off)
    const open = getOpenInterval(ds)
    if (open === null) continue
    const special = specialSunday(ds)
    if (open && special?.min) {
      const a = Math.max(0, Math.floor((open.start + off * DAY_MIN) / SLOT_MIN))
      const b = Math.min(DAY_SLOTS, Math.ceil((open.end + off * DAY_MIN) / SLOT_MIN))
      for (let i = a; i < b; i++) arr[i] = Math.max(arr[i], special.min)
    }
    ;(data.planning?.demand || []).forEach((d) => {
      if (!d.days.includes(_dowOf(ds)) || (d.from && ds < d.from) || (d.to && ds > d.to)) return
      const r = _rangeMinutes(d.start, d.end)
      // Demand that starts before opening belongs to the after-midnight part of late hours
      for (const shift of open ? [0, DAY_MIN] : [0]) {
        const s = (open ? Math.max(r.start + shift, open.start) : r.start) + off * DAY_MIN
        const e = (open ? Math.min(r.end + shift, open.end) : r.end) + off * DAY_MIN
        const a = Math.max(0, Math.floor(s / SLOT_MIN))
        const b = Math.min(DAY_SLOTS, Math.ceil(e / SLOT_MIN))
        for (let i = a; i < b; i++) arr[i] = Math.max(arr[i], d.min)
      }
    })
  }
  return arr
}

// Zones after setting people(now) for some cells of the staffing grid.
// cells: [{day, start, end}] in minutes; open(day) = the day's hours or null; from/to = the
// period whose zones are edited ('' = permanent). The zones of the touched days are written
// again without overlaps, days with the same zone together. All others stay.
function editDemand(demand, cells, people, open, from = '', to = '') {
  const mine = (r) => (r.from || '') === from && (r.to || '') === to && _validRange(r)
  const days = new Set(cells.map((c) => c.day))
  const out = demand
    .map((r) => (mine(r) ? { ...r, days: r.days.filter((d) => !days.has(d)) } : r))
    .filter((r) => !mine(r) || r.days.length)
  days.forEach((day) => {
    const need = new Array(2 * DAY_SLOTS).fill(0)
    demand.filter((r) => mine(r) && r.days.includes(day)).forEach((r) => {
      const z = _rangeMinutes(r.start, r.end)
      for (let i = Math.floor(z.start / SLOT_MIN); i < Math.ceil(z.end / SLOT_MIN); i++) need[i] = Math.max(need[i], Number(r.min) || 0)
    })
    cells.filter((c) => c.day === day).forEach((c) => {
      const slots = []
      for (let i = Math.floor(c.start / SLOT_MIN); i < Math.ceil(c.end / SLOT_MIN); i++) slots.push(i)
      // After midnight a zone may also be written as 00:00–02:00 (see requiredForDate)
      const early = (i) => i >= DAY_SLOTS && (open(day)?.start ?? 0) >= (i - DAY_SLOTS + 1) * SLOT_MIN
      const n = people(Math.max(0, ...slots.map((i) => Math.max(need[i], early(i) ? need[i - DAY_SLOTS] : 0))))
      slots.forEach((i) => {
        need[i] = Math.max(0, Math.min(200, Math.floor(n) || 0))
        if (early(i)) need[i - DAY_SLOTS] = 0
      })
    })
    // A zone cannot start after midnight of its own day: written as 00:00–02:00 it means the
    // late part only before opening. Beyond closing it asks for nobody, so it is dropped.
    const o = open(day)
    const lateEnd = o ? Math.min(Math.ceil(o.end / SLOT_MIN), DAY_SLOTS + Math.floor(o.start / SLOT_MIN)) : 2 * DAY_SLOTS
    for (let a = 0; a < need.length; ) {
      let b = a + 1
      while (b < need.length && need[b] === need[a] && b - a < DAY_SLOTS) b++
      const end = a >= DAY_SLOTS ? Math.min(b, lateEnd) : b
      if (need[a] && a < end) {
        const zone = { start: _hhmm(a * SLOT_MIN), end: _hhmm(end * SLOT_MIN), min: need[a] }
        const same = out.find((r) => mine(r) && r.start === zone.start && r.end === zone.end && Number(r.min) === zone.min)
        if (same) same.days = [...new Set([...same.days, day])].sort()
        else out.push({ days: [day], ...zone, ...(from ? { from } : {}), ...(to ? { to } : {}) })
      }
      a = b
    }
  })
  return out
}

// Consecutive understaffed slots: [{start, end, have, need}] (have = worst point)
function shortagesForDate(dateStr, shifts = data.shifts) {
  const cov = coverageForDate(dateStr, shifts)
  const req = requiredForDate(dateStr)
  const out = []
  let cur = null
  for (let i = 0; i < DAY_SLOTS; i++) {
    if (cov[i] >= req[i]) {
      cur = null
      continue
    }
    if (cur && cur.need === req[i]) {
      cur.end = (i + 1) * SLOT_MIN
      cur.have = Math.min(cur.have, cov[i])
    } else {
      cur = { start: i * SLOT_MIN, end: (i + 1) * SLOT_MIN, have: cov[i], need: req[i] }
      out.push(cur)
    }
  }
  return out
}

function shortageText(s) {
  return `${_hhmm(s.start)}–${_hhmm(s.end)}: ${s.have} από ${s.need} άτομα`
}

// Why people are missing. Claims "impossible" only when it is: at the worst quarter fewer
// people could possibly be there than are required.
function explainShortage(dateStr, s, shifts = data.shifts) {
  const cov = coverageForDate(dateStr, shifts)
  const req = requiredForDate(dateStr)
  let least = Infinity
  let who = []
  for (let i = s.start / SLOT_MIN; i < s.end / SLOT_MIN; i++) {
    const t = i * SLOT_MIN
    const why = data.employees.map((emp) => [emp, _cannotWorkAt(emp, dateStr, t, shifts)])
    // Whoever is there counts as able, whatever the settings say
    const able = Math.max(cov[i], why.filter(([, w]) => !w).length)
    if (able < req[i] && able < least) {
      least = able
      who = why.filter(([, w]) => w && w !== '-')
    }
  }
  if (least === Infinity) return 'δεν βρέθηκε συνδυασμός'
  const list = who.slice(0, 4).map(([e, w]) => `${employeeLabel(e) || e.vat}: ${w}`).join(', ')
  return `δεν γίνεται: μπορούν μόνο ${least}${list ? ` (${list}${who.length > 4 ? ', …' : ''})` : ''}`
}

// Reason, '' = could be there, '-' = not to be listed
function _cannotWorkAt(emp, dateStr, t, shifts) {
  const open = getOpenInterval(dateStr)
  if (!open || t < open.start) return '' // runs over from the previous day: not judged here
  if (!isEmployed(emp, dateStr)) return '-'
  const s = shifts[`${emp.vat}_${dateStr}`]
  const special = specialSunday(dateStr)
  if (isPaidOrUnpaidAbsence(s)) return absenceLabel(s.type).toLowerCase()
  if (s?.locked && !(isWorkingType(s) && shiftIntervalsMinutes(s).some((x) => x.start <= t && t < x.end))) return 'κλειδωμένο κελί'
  if (special ? emp.noOpenSundays : getRestDaysForEmployee(emp.vat).includes(_dowOf(dateStr)))
    return special ? 'δεν εργάζεται Κυριακές' : 'σταθερό ρεπό'
  const a = emp.availability?.[_dowOf(dateStr)]
  if (a === null && !special) return 'μη διαθεσιμότητα'
  if (a) {
    const r = _rangeMinutes(a.start, a.end)
    if (t < r.start || t >= r.end) return 'ώρες διαθεσιμότητας'
  }
  return ''
}

// Person-hours the zones ask for and the contracts have left, open Sundays apart
function _hoursSupply(dates, shifts) {
  const days = dates.filter((ds) => !specialSunday(ds))
  const slots = days.reduce((n, ds) => n + requiredForDate(ds).reduce((a, b) => a + b, 0), 0)
  let have = 0
  data.employees.forEach((emp) => {
    if (!isEmployed(emp, dates[0])) return
    const day = dailyMinutes(emp)[0] / 60
    const off = days.filter((ds) => isPaidOrUnpaidAbsence(shifts[`${emp.vat}_${ds}`]) || (holidayNotRest(emp.vat, ds) && !getOpenInterval(ds))).length
    const worked = days.reduce((n, ds) => n + shiftTotalHours(shifts[`${emp.vat}_${ds}`]), 0)
    have += Math.max(worked, Number(emp.weekWorkingHours || 40) - off * day)
  })
  const round = (x) => Math.round(x * 10) / 10
  return { need: round((slots * SLOT_MIN) / 60), have: round(have) }
}

// ─── Cover groups ─────────────────────────────────────────────────────────
// Employees with the same coverGroup: one of them must be there at every open hour.
// Two of them get opposite shifts and different days off, a third fills their rests.

// {name: [employees]} of the groups with at least two people on that date
function coverGroups(dateStr) {
  const map = new Map()
  data.employees.forEach((e) => {
    if (e.coverGroup && isEmployed(e, dateStr)) map.set(e.coverGroup, [...(map.get(e.coverGroup) || []), e])
  })
  return new Map([...map].filter(([, list]) => list.length > 1))
}

// Open hours with nobody of the group: [{start, end}] in minutes
function groupGaps(members, dateStr, shifts = data.shifts) {
  const open = getOpenInterval(dateStr)
  if (!open) return []
  const here = []
  members.forEach((e) => {
    for (const off of [-1, 0, 1])
      _onsiteIntervals(shifts[`${e.vat}_${plusDaysISO(dateStr, off)}`]).forEach((i) =>
        here.push({ start: i.start + off * DAY_MIN, end: i.end + off * DAY_MIN }),
      )
  })
  const gaps = []
  let at = open.start
  here.sort((a, b) => a.start - b.start).forEach((i) => {
    if (i.start >= open.end) return
    if (i.start > at) gaps.push({ start: at, end: i.start })
    at = Math.max(at, i.end)
  })
  if (at < open.end) gaps.push({ start: at, end: open.end })
  return gaps
}

function groupGapsText(gaps) {
  return gaps.map((g) => `${_hhmm(g.start)}–${_hhmm(g.end)}`).join(', ')
}

// ─── Rotating rest ────────────────────────────────────────────────────────
// The rest moves to the next allowed weekday every week. The turn is counted from a
// date (emp.rotateFrom), not from the last rest, so a displaced rest does not shift it.

// Only Sunday is fixed, or nothing
function rotates(emp) {
  return !!data.planning?.rotatingRest?.length && getRestDaysForEmployee(emp.vat).every((d) => d === 6)
}

// There is a rest to move besides Sunday
function hasTurn(emp) {
  return rotates(emp) && Number(emp.weekWorkingDays || 5) < 6
}

// Allowed weekdays in order of preference for the week of monday
function rotationOrder(monday, from) {
  const days = data.planning.rotatingRest
  const at = Math.max(0, days.findIndex((d) => d >= _dowOf(from)))
  const weeks = Math.round((parseISODateLocal(monday) - parseISODateLocal(getWeekKeyFromDateStr(from))) / (7 * 864e5))
  const n = days.length
  const first = (((at + weeks) % n) + n) % n
  return [...days.slice(first), ...days.slice(0, first)]
}

// Start for whoever has none: goes on from the previous week, else spread over the staff
function defaultRotateFrom(emp, monday) {
  const days = data.planning.rotatingRest
  const n = days.length
  const before = [0, 1, 2, 3, 4, 5, 6].map((d) => plusDaysISO(monday, d - 7))
  const at = (ds) => data.shifts[`${emp.vat}_${ds}`]
  if (before.some((ds) => !specialSunday(ds) && isWorkingType(at(ds)))) {
    const off = days.map((d) => (at(before[d])?.type === 'AN' || isNonWorkingType(at(before[d]))) && !holidayNotRest(emp.vat, before[d]))
    // Of several consecutive rests the first one is the turn
    let i = off.findIndex((x, k) => x && !off[(k + n - 1) % n])
    if (i < 0) i = off.indexOf(true)
    if (i >= 0) return before[days[i]]
  }
  const staff = data.employees.filter((e) => isEmployed(e, monday) && hasTurn(e))
  return plusDaysISO(monday, days[Math.max(0, staff.indexOf(emp)) % n])
}

// ─── Weekly generator ─────────────────────────────────────────────────────
// ponytail: greedy + single-shift moves + redoing random employees, not proven optimal.
// An exact solver only if real weeks show shortages a person can see how to fix.

function _seededRandom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Minutes of each working day: equal days in half hours. What is left of the week goes
// to the last day (31h in 5 days = 6+6+6+6+7), spilling backwards past 8h.
function dailyMinutes(emp) {
  const week = Math.round(Number(emp.weekWorkingHours || 40) * 60)
  return splitMinutes(week, Math.max(1, Math.round(Number(emp.weekWorkingDays || 5))))
}

function splitMinutes(week, days) {
  const base = Math.floor(week / days / 30) * 30 || Math.floor(week / days)
  const out = new Array(days).fill(base)
  const cap = Math.max(480, base + 30)
  let left = week - base * days
  for (let i = days - 1; i >= 0 && left > 0; i--) {
    const add = Math.min(left, cap - base)
    out[i] += add
    left -= add
  }
  return out
}

// Shifts an employee may be given on a date, all inside hours and availability
function candidateShifts(emp, dateStr, dur = dailyMinutes(emp)[0]) {
  const open = getOpenInterval(dateStr)
  if (!open || !isEmployed(emp, dateStr)) return []
  const starts = new Set()
  const lastStart = Math.min(open.end, DAY_MIN) - SLOT_MIN
  for (let s = open.start; s <= lastStart; s += 30) starts.add(s)
  if (open.end - dur >= open.start && open.end - dur < DAY_MIN) starts.add(open.end - dur)
  // Availability like 09:15–17:15 needs its own start
  const av = emp.availability?.[_dowOf(dateStr)]
  if (av) {
    const r = _rangeMinutes(av.start, av.end)
    for (const s of [r.start, r.end - dur]) if (s >= open.start && s < DAY_MIN) starts.add(s)
  }
  const list =
    dur > 0 && dur < DAY_MIN
      ? [...starts].map((s) => ({ type: 'ΕΡΓ', start: _hhmm(s), end: _hhmm(s + dur) }))
      : []
  return list.filter((s) => _allowedShift(emp, s, dateStr))
}

// The shift a click in edit mode writes: contract hours, the earliest start that keeps the rest rules,
// or the whole common time when hours and availability leave less. null = cannot work that day
function defaultShift(emp, dateStr) {
  const open = getOpenInterval(dateStr)
  const av = emp.availability?.[_dowOf(dateStr)]
  const special = specialSunday(dateStr)
  if (open === null || !isEmployed(emp, dateStr) || (special ? emp.noOpenSundays : av === null)) return null
  const plan = dailyMinutes(emp)
  const monday = getWeekKeyFromDateStr(dateStr)
  // The remainder of the contract goes to the last day of the week
  const taken = [0, 1, 2, 3, 4, 5, 6].filter((d) => {
    const ds = plusDaysISO(monday, d)
    const s = data.shifts[`${emp.vat}_${ds}`]
    return ds !== dateStr && !specialSunday(ds) && (isWorkingType(s) || isPaidOrUnpaidAbsence(s))
  }).length
  const dur = special ? Math.min(plan[0], SUNDAY_FREE_HOURS * 60) : (plan[taken] ?? plan[0])
  const list = candidateShifts(emp, dateStr, dur)
  if (list.length) return list.find((s) => validate11hRestBetweenDays(emp.vat, dateStr, s).ok) || list[0]
  const r = av ? _rangeMinutes(av.start, av.end) : null
  const start = Math.max(open?.start ?? r?.start ?? 9 * 60, r?.start ?? 0)
  const end = Math.min(start + dur, open?.end ?? Infinity, r?.end ?? Infinity)
  return end > start ? { type: 'ΕΡΓ', start: _hhmm(start), end: _hhmm(end) } : null
}

function _allowedShift(emp, s, dateStr) {
  return (
    shiftTotalHours(s) <= (window.MAX_SHIFT_HOURS || 13) &&
    !outsideHours(s, dateStr) &&
    !outsideAvailability(emp, s, dateStr)
  )
}

// Adds the part of the week that does not divide equally to the last generated days,
// before or after the shift, whichever covers more. Expects data.shifts === result.
function _addRemainder(p, placed, result) {
  const { emp } = p
  const plan = p.plan || dailyMinutes(emp)
  const base = plan[0]
  const week = plan.reduce((a, b) => a + b, 0)
  const mine = placed.filter((x) => x.p === p).sort((x, y) => y.f.d - x.f.d)
  let used = p.debt ? base : 0
  p.dates.forEach((ds) => {
    if (specialSunday(ds)) return
    const s = result[`${emp.vat}_${ds}`]
    if (isWorkingType(s)) used += Math.round(shiftTotalHours(s) * 60)
    else if (isPaidOrUnpaidAbsence(s) || holidayNotRest(emp.vat, ds)) used += base
  })
  if (p.leaving) return // not a whole week
  // p.plan is only what the days before have left over, so nothing is taken off it
  let left = p.plan ? week - base * plan.length : Math.min(week - base * plan.length, week - used)
  for (const { f, c } of mine) {
    if (left <= 0) break
    const k = `${emp.vat}_${f.ds}`
    const start = toMinutes(c.shift.start)
    for (let add = Math.min(left, plan[plan.length - 1] - base); add > 0; add -= 30) {
      let best = null
      for (const before of [0, add]) {
        if (start < before) continue
        const s = { ...c.shift, start: _hhmm(start - before), end: _hhmm(start - before + base + add) }
        if (!_allowedShift(emp, s, f.ds)) continue
        if (!validate11hRestBetweenDays(emp.vat, f.ds, s).ok || !validate24hRestInAny7Days(emp.vat, f.ds, s).ok) continue
        const missing = [f.ds, plusDaysISO(f.ds, 1)]
          .flatMap((ds) => shortagesForDate(ds, { ...result, [k]: s }))
          .reduce((n, g) => n + (g.need - g.have) * (g.end - g.start), 0)
        if (!best || missing < best.missing) best = { s, missing }
      }
      if (!best) continue
      result[k] = best.s
      left -= add
      break
    }
  }
}

function planHoursText(min) {
  return `${Math.round((min / 60) * 100) / 100}ω`
}

// Where a shift lies in the day: -1 = starts at opening, +1 = ends at closing
function shiftLateness(shift, dateStr) {
  const open = getOpenInterval(dateStr)
  const ivs = isWorkingType(shift) ? shiftIntervalsMinutes(shift) : []
  if (!open || !ivs.length) return 0
  const before = ivs[0].start - open.start
  const after = open.end - ivs[ivs.length - 1].end
  return before + after > 0 ? Math.max(-1, Math.min(1, (before - after) / (before + after))) : 0
}

// Weight of a pair of days with different start (see cost in generateWeek)
const HABIT = 12
// Weight of (mornings - evenings)² within the week of an employee, and of a shift that
// is neither. A move of one shift never outweighs TURN or a missing quarter.
const MIX = 40
// Weight of one Saturday above or below the average of the last 8 weeks
const SAT_FAIR = 24
// Weight of working on the day of one's turn to rest: above any balance, below one
// missing quarter of an hour (1000)
const TURN = 990
// A quarter without anyone of a cover group weighs as much as this many missing people
const GROUP = 5

// The day a half-planned week goes on from: the one after the days already scheduled, counted
// from Monday. A single shift is not a scheduled day: at least half of the staff work, or
// nobody is left without an entry. Monday when there are none, or nothing left to plan.
function continueFrom(weekStart) {
  const monday = formatDate(getMonday(new Date(weekStart)))
  const dates = Array.from({ length: 7 }, (_, i) => plusDaysISO(monday, i))
  let next = 0
  for (let d = 0; d < 7; d++) {
    if (getOpenInterval(dates[d]) === null) continue
    const cells = data.employees.filter((e) => isEmployed(e, dates[d])).map((e) => data.shifts[`${e.vat}_${dates[d]}`])
    const working = cells.filter(isWorkingType).length
    if (!working || (working * 2 < cells.length && cells.some((s) => !s))) break
    next = d + 1
  }
  return dates.slice(next).some((ds) => getOpenInterval(ds)) ? dates[next] : monday
}

// opts: {replaceShifts, replaceRest, anchors?, from?}. The days of the week before `from`
// stay as they are, empty cells too, and the week goes on from them. Never modifies data.shifts.
// Returns {shifts: {key: shift|null} (changed cells only), warnings: [text], rows, dates,
// anchors: {vat: rotateFrom} of the employees who have none stored}
function generateWeek(weekStart, opts = {}) {
  const monday = formatDate(getMonday(new Date(weekStart)))
  const dates = Array.from({ length: 7 }, (_, i) => plusDaysISO(monday, i))
  const warnings = []
  const saved = data.shifts
  const base = { ...saved }
  const key = (emp, ds) => `${emp.vat}_${ds}`
  const done = (ds) => !!opts.from && ds < opts.from

  data.employees.forEach((emp) =>
    dates.forEach((ds) => {
      if (done(ds)) return
      const s = base[key(emp, ds)]
      if (s?.locked) return
      if (opts.replaceShifts && isWorkingType(s)) delete base[key(emp, ds)]
      // An open Sunday is always up for staffing: its rest was usually filled in
      // automatically. Whoever is not needed gets it back below. Availability protects.
      if (specialSunday(ds) && s?.type === 'AN') delete base[key(emp, ds)]
      // Rest written on a holiday is not rest (see holidayNotRest): place it elsewhere
      if (s?.type === 'AN' && holidayNotRest(emp.vat, ds)) delete base[key(emp, ds)]
      // Fixed rest days stay even when rest is replaced
      if (opts.replaceRest && (s?.type === 'AN' || isNonWorkingType(s)) && (specialSunday(ds) || !getRestDaysForEmployee(emp.vat).includes(_dowOf(ds))))
        delete base[key(emp, ds)]
    }),
  )

  const anchors = {}

  // Per-employee plan: free days with their candidates, and how many to fill
  const plans = data.employees.filter((emp) => isEmployed(emp, monday)).map((emp) => {
    const rest = getRestDaysForEmployee(emp.vat)
    const free = []
    const tooShort = []
    let used = 0
    dates.forEach((ds, d) => {
      const s = base[key(emp, ds)]
      if (specialSunday(ds)) return // staffed separately, outside the week's days
      if (isWorkingType(s) || isPaidOrUnpaidAbsence(s)) used++
      else if (!s && !done(ds) && !rest.includes(d)) {
        const cands = candidateShifts(emp, ds).map((shift) => ({ shift, ivs: _onsiteIntervals(shift) }))
        const holiday = holidayNotRest(emp.vat, ds)
        // An open holiday cannot be the day off either, so it is worked first
        const open = getOpenInterval(ds)
        if (open && dailyMinutes(emp)[0] > open.end - open.start) tooShort.push(DAY_ABBREV[d])
        const worked = holiday && Number(emp.weekWorkingDays || 5) >= 5
        // must = worked before the other days: no rest is allowed there
        const must = worked || (d < 6 && rotates(emp) && !data.planning.rotatingRest.includes(d))
        if (cands.length) free.push({ d, ds, cands, holiday: worked, must })
        else if (holiday) used++
      } else if (holidayNotRest(emp.vat, ds)) used++
    })
    // How often each weekday was worked lately: a day worked less is worked now,
    // so the rest day moves around
    const recent = new Array(7).fill(0)
    for (let w = 1; w <= 4; w++)
      dates.forEach((ds, d) => {
        if (isWorkingType(saved[key(emp, plusDaysISO(ds, -7 * w))])) recent[d]++
      })
    // Mornings against evenings: eight previous weeks, plus what this week already has
    const past = { late: 0, am: 0, pm: 0, sat: 0, weeks: 0 }
    for (let w = 0; w <= 8; w++) {
      const on = (d) => isWorkingType(saved[key(emp, plusDaysISO(dates[d], -7 * w))])
      if (w && on(5)) past.sat++
      if (w && [0, 1, 2, 3, 4, 5].some(on)) past.weeks++
      dates.forEach((ds) => {
        const day = plusDaysISO(ds, -7 * w)
        if (specialSunday(day)) return
        const l = shiftLateness((w ? saved : base)[key(emp, day)], day)
        past.late += l
        if (!w) return // counted with the result
        if (l < 0) past.am++
        if (l > 0) past.pm++
      })
    }
    // Extra rest owed for the previous Sunday takes one working day
    const debt = sundayRestDebt(emp.vat, monday, base)
    const days = debt ? debt.allowed : Number(emp.weekWorkingDays || 5)
    if (tooShort.length)
      warnings.push(`${employeeLabel(emp) || emp.vat}: ${planHoursText(dailyMinutes(emp)[0])} ανά ημέρα δεν χωρούν στο ωράριο (${tooShort.join(', ')})`)
    const leaving = !isEmployed(emp, dates[6])
    let target = Math.max(0, Math.min(days - used, leaving ? free.length : 7))
    // The days before: same hours if possible, and the rest of the contract in the days left
    const fixed = dates
      .filter((ds) => done(ds) && !specialSunday(ds) && isWorkingType(base[key(emp, ds)]))
      .map((ds) => ({ shift: base[key(emp, ds)], late: shiftLateness(base[key(emp, ds)], ds) }))
    let plan = null
    if (fixed.length && !leaving && Math.min(target, free.length)) {
      const normal = dailyMinutes(emp)
      let left = normal.reduce((a, b) => a + b, 0) - (debt ? normal[0] : 0)
      let n = Math.min(target, free.length)
      const worked = dates.filter((ds) => !specialSunday(ds) && isWorkingType(base[key(emp, ds)])).map((ds) => Math.round(shiftTotalHours(base[key(emp, ds)]) * 60))
      left -= worked.reduce((a, b) => a + b, 0) + normal[0] * (used - worked.length)
      // Hours as in the contract: nothing to make up for
      const kept = worked.every((m) => m === normal[0]) && left === normal[0] * n + (normal.reduce((a, b) => a + b, 0) - normal[0] * normal.length)
      if (!kept) {
        // No shift under two hours, unless the contract itself has them: fewer days instead
        const few = Math.max(0, Math.min(n, Math.floor(left / Math.min(120, normal[0]))))
        if (few < n) target = n = few
        if (n) {
          // Up to 8 hours a day, or what the contract has
          plan = splitMinutes(Math.min(left, n * Math.max(480, normal[0])), n)
          free.forEach((f) => (f.cands = candidateShifts(emp, f.ds, plan[0]).map((shift) => ({ shift, ivs: _onsiteIntervals(shift) }))))
          for (let i = free.length - 1; i >= 0; i--) if (!free[i].cands.length) free.splice(i, 1)
        }
      }
    }
    free.forEach((f) => f.cands.forEach((c) => (c.late = shiftLateness(c.shift, f.ds))))
    let order = []
    if (hasTurn(emp)) {
      // A rest taken in the days before is this week's turn
      const taken = fixed.length && dates.find((ds, d) => done(ds) && data.planning.rotatingRest.includes(d) && base[key(emp, ds)]?.type === 'AN')
      if (!emp.rotateFrom) anchors[emp.vat] = opts.anchors?.[emp.vat] || taken || defaultRotateFrom(emp, monday)
      order = rotationOrder(monday, emp.rotateFrom || anchors[emp.vat])
    }
    // The days to be left empty: an open Sunday, then the ones whose turn it is
    if (rotates(emp))
      [6, ...order]
        .map((d) => free.find((f) => f.d === d && !f.must))
        .filter(Boolean)
        .slice(0, Math.max(0, free.length - target))
        .forEach((f) => (f.turn = true))
    // Mornings against evenings this week has already
    const side = dates.reduce((n, ds) => n + (specialSunday(ds) ? 0 : Math.sign(shiftLateness(base[key(emp, ds)], ds))), 0)
    return { emp, dates, free, recent, past, debt, leaving, target, order, side, fixed, plan }
  })
  // Saturdays: against the average of whoever can work this one. With little history
  // the count is scaled up, so a new employee does not get them all.
  const onSat = plans.filter((p) => p.free.some((f) => f.d === 5))
  const rate = (p) => (p.past.weeks ? (p.past.sat / p.past.weeks) * 8 : null)
  const known = onSat.map(rate).filter((x) => x !== null)
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0
  plans.forEach((p) => (p.satBias = (rate(p) ?? mean) - mean))

  // Week-long slot arrays: 7 days + spill into the next Monday
  const total = DAY_SLOTS * 8
  const required = new Array(total).fill(0)
  const startCov = new Array(total).fill(0)
  ;[...dates, plusDaysISO(monday, 7)].forEach((ds, d) => {
    const req = requiredForDate(ds)
    const cov = coverageForDate(ds, base)
    for (let i = 0; i < DAY_SLOTS; i++) {
      // Next Monday is not being planned, so it only counts as spill space
      required[d * DAY_SLOTS + i] = d < 7 && !specialSunday(ds) && !done(ds) ? req[i] : 0
      startCov[d * DAY_SLOTS + i] = cov[i]
    }
  })

  // The same for every cover group: where one of them is required, who is already there
  const groups = new Map()
  coverGroups(monday).forEach((members, name) => {
    const need = new Array(total).fill(0)
    const start = new Array(total).fill(0)
    dates.forEach((ds, d) => {
      const open = specialSunday(ds) || done(ds) ? null : getOpenInterval(ds)
      if (open) _addInterval(need, open.start + d * DAY_MIN, open.end + d * DAY_MIN, 1)
    })
    for (let d = -1; d < 7; d++)
      members.forEach((e) =>
        _onsiteIntervals(base[key(e, plusDaysISO(monday, d))]).forEach((i) => _addInterval(start, i.start + d * DAY_MIN, i.end + d * DAY_MIN, 1)),
      )
    groups.set(name, { members, need, start })
  })

  // The same hours for all mornings of the week, and for all evenings
  const habitOf = (a, b) => (a.shift.start === b.shift.start || a.late * b.late < 0 ? 0 : HABIT)
  const fixedHabit = (p, c) => p.fixed.reduce((n, o) => n + habitOf(o, c), 0)
  const mixOf = (p, cs) => {
    const diff = cs.reduce((n, c) => n + Math.sign(c.late), p.side)
    return MIX * (diff * diff + cs.filter((c) => !c.late).length)
  }

  const attempt = (rand, keepTurns) => {
    const trial = { ...base }
    const cov = startCov.slice()
    const gcov = new Map([...groups].map(([name, g]) => [name, g.start.slice()]))
    const noOne = (g, gc, i) => g && g.need[i] > 0 && gc[i] <= 0
    const left = plans.map((p) => ({ ...p, need: p.target, free: p.free.slice() }))
    data.shifts = trial // the existing rest validators read data.shifts
    const score = (p, f, c) => {
      let deficit = 0
      let surplus = 0
      let n = 0
      const g = groups.get(p.emp.coverGroup)
      const gc = gcov.get(p.emp.coverGroup)
      c.ivs.forEach((iv) => {
        const a = Math.ceil((iv.start + f.d * DAY_MIN) / SLOT_MIN)
        const b = Math.floor((iv.end + f.d * DAY_MIN) / SLOT_MIN)
        for (let i = a; i < b && i < total; i++) {
          if (noOne(g, gc, i)) deficit += GROUP
          const gap = required[i] - cov[i]
          if (gap > 0) deficit += gap
          else surplus -= gap
          n++
        }
      })
      return deficit * 100 - (n ? (surplus / n) * 20 : 0) - p.recent[f.d] * 2 - 2 * p.past.late * c.late - (f.d === 5 ? SAT_FAIR * p.satBias : 0) - (f.turn ? 50 : 0) + rand() * 4
    }
    const valid = (p, f, c) =>
      validate11hRestBetweenDays(p.emp.vat, f.ds, c.shift).ok &&
      validate24hRestInAny7Days(p.emp.vat, f.ds, c.shift).ok
    const place = (p, f, c, n) => {
      if (n > 0) trial[key(p.emp, f.ds)] = { ...c.shift }
      else delete trial[key(p.emp, f.ds)]
      const gc = gcov.get(p.emp.coverGroup)
      c.ivs.forEach((iv) => {
        _addInterval(cov, iv.start + f.d * DAY_MIN, iv.end + f.d * DAY_MIN, n)
        if (gc) _addInterval(gc, iv.start + f.d * DAY_MIN, iv.end + f.d * DAY_MIN, n)
      })
    }

    // 1. Greedy. Only scores near the last placed day change, and an option that
    // breaks a rest rule never becomes valid again, so both are kept between steps.
    const placed = []
    const fill = (some, skipTurns) => {
      let options = []
      some.forEach((p) =>
        p.free.forEach((f) => {
          if ((skipTurns && f.turn) || placed.some((x) => x.p === p && x.f === f)) return
          f.cands.forEach((c) => options.push({ p, f, c, r: rand() * 4 + (f.must ? 1e9 : 0) }))
        }),
      )
      options.forEach((o) => (o.s = score(o.p, o.f, o.c) + o.r))
      for (;;) {
        let o = null
        for (const x of options) if (x.p.need > 0 && (!o || x.s > o.s)) o = x
        if (!o) break
        if (!valid(o.p, o.f, o.c)) {
          options = options.filter((x) => x !== o)
          // Cannot be worked at all: still a holiday, not one of the rest days
          if (o.f.holiday && !options.some((x) => x.p === o.p && x.f === o.f)) o.p.need--
          continue
        }
        place(o.p, o.f, o.c, 1)
        placed.push({ p: o.p, f: o.f, c: o.c })
        o.p.need--
        options = options.filter((x) => x.p.need > 0 && !(x.p === o.p && x.f === o.f))
        options.forEach((x) => {
          if (Math.abs(x.f.d - o.f.d) <= 1) x.s = score(x.p, x.f, x.c) + x.r
        })
      }
    }

    const greedy = (some) => {
      if (keepTurns) fill(some, true)
      if (!keepTurns || some.some((p) => p.need > 0)) fill(some, false)
    }

    // 2. Local improvement: move one shift to another time or free day of the same employee
    const cost = (p, f, c) => {
      let sum = 0
      const g = groups.get(p.emp.coverGroup)
      const gc = gcov.get(p.emp.coverGroup)
      c.ivs.forEach((iv) => {
        const a = Math.ceil((iv.start + f.d * DAY_MIN) / SLOT_MIN)
        const b = Math.min(total, Math.floor((iv.end + f.d * DAY_MIN) / SLOT_MIN))
        if (g) for (let i = a; i < b; i++) if (noOne(g, gc, i)) sum -= 1000 * GROUP
        for (let i = a; i < b; i++) sum += cov[i] < required[i] ? -1000 : 2 * (cov[i] - required[i]) + 1
      })
      return sum
    }
    const improve = () => {
      for (let pass = 0, improved = true; improved && pass < 20; pass++) {
        improved = false
        for (const x of placed) {
          place(x.p, x.f, x.c, -1)
          const mates = placed.filter((y) => y !== x && y.p === x.p)
          const others = new Set(mates.map((y) => y.f))
          // Same hours every day, as long as it does not leave anyone missing
          const habit = (c) => mates.reduce((n, y) => n + habitOf(y.c, c), fixedHabit(x.p, c)) + mixOf(x.p, [...mates.map((y) => y.c), c])
          // Balanced mornings and evenings: grows with the distance from an equal share
          const sum = mates.reduce((n, y) => n + y.c.late, x.p.past.late)
          const fair = (c, f) => (sum + c.late) ** 2 + (f.d === 5 ? SAT_FAIR * x.p.satBias : 0) + (f.turn ? TURN : 0)
          let bestF = x.f
          let bestC = x.c
          let bestCost = cost(x.p, x.f, x.c) + habit(x.c) + fair(x.c, x.f)
          x.p.free.forEach((f) => {
            if (others.has(f) || f.must !== x.f.must) return
            f.cands.forEach((c) => {
              const k = cost(x.p, f, c) + habit(c) + fair(c, f)
              if (k < bestCost && valid(x.p, f, c)) {
                bestF = f
                bestC = c
                bestCost = k
                improved = true
              }
            })
          })
          x.f = bestF
          x.c = bestC
          place(x.p, x.f, x.c, 1)
        }
      }
    }

    // Two employees exchange their shifts of a day, or of all days from/up to one
    // (rest between shifts may not allow a single day). Coverage stays exactly the same.
    const exchange = () => {
      const own = (p) => {
        const cs = placed.filter((x) => x.p === p).map((x) => x.c)
        let sum = mixOf(p, cs) + cs.reduce((n, c) => n + c.late, p.past.late) ** 2
        cs.forEach((c, i) => {
          sum += fixedHabit(p, c)
          cs.slice(i + 1).forEach((o) => (sum += habitOf(c, o)))
        })
        return sum
      }
      const group = (p) => (groups.has(p.emp.coverGroup) ? p.emp.coverGroup : '')
      const twin = (f, s) => f.cands.find((c) => c.shift.start === s.start && c.shift.end === s.end)
      const pairs = left.flatMap((p, i) => left.slice(i + 1).map((q) => [p, q])).filter(([p, q]) => group(p) === group(q))
      for (let pass = 0, improved = true; improved && pass < 5; pass++) {
        improved = false
        for (const [p, q] of pairs) {
          const days = []
          placed.forEach((x) => {
            const y = x.p === p && placed.find((z) => z.p === q && z.f.d === x.f.d)
            if (y) days.push([x, y])
          })
          days.sort((a, b) => a[0].f.d - b[0].f.d)
          const sets = days.flatMap((d, i) => [[d], days.slice(i), days.slice(0, i + 1)])
          let before = own(p) + own(q)
          for (const set of sets) {
            const moves = set
              .filter(([x, y]) => x.c.shift.start !== y.c.shift.start || x.c.shift.end !== y.c.shift.end)
              .flatMap(([x, y]) => [[x, x.c, twin(x.f, y.c.shift)], [y, y.c, twin(y.f, x.c.shift)]])
            if (!moves.length || moves.some((m) => !m[2])) continue
            const put = (n) => moves.forEach((m) => (m[0].c = m[n]))
            put(2)
            const after = own(p) + own(q)
            put(1)
            if (after >= before) continue
            const apply = (n) => {
              moves.forEach(([x]) => place(x.p, x.f, x.c, -1))
              put(n)
              moves.forEach(([x]) => place(x.p, x.f, x.c, 1))
            }
            apply(2)
            if (moves.every(([x]) => valid(x.p, x.f, x.c))) {
              before = after
              improved = true
            } else apply(1)
          }
        }
      }
    }

    const measure = () => {
      let deficit = 0
      let spread = 0
      for (let i = 0; i < total; i++) {
        deficit += Math.max(0, required[i] - cov[i])
        spread += Math.max(0, cov[i] - required[i]) ** 2
      }
      const unplaced = left.reduce((n, p) => n + p.need, 0)
      placed.forEach((x, n) => {
        spread += fixedHabit(x.p, x.c)
        for (let m = n + 1; m < placed.length; m++)
          if (placed[m].p === x.p) spread += habitOf(placed[m].c, x.c)
      })
      left.forEach((p) => {
        spread += mixOf(p, placed.filter((x) => x.p === p).map((x) => x.c))
        spread += placed.reduce((n, x) => (x.p === p ? n + x.c.late : n), p.past.late) ** 2
        if (placed.some((x) => x.p === p && x.f.d === 5)) spread += SAT_FAIR * p.satBias
      })
      let alone = 0
      groups.forEach((g, name) => {
        const gc = gcov.get(name)
        for (let i = 0; i < total; i++) if (noOne(g, gc, i)) alone++
      })
      const turns = placed.filter((x) => x.f.turn).length
      return { rank: (deficit + GROUP * alone) * 1e8 + unplaced * 1e10 + turns * 1e5 + spread, complete: !deficit && !unplaced }
    }

    greedy(left)
    improve()
    // 3. People still missing: redo one to three random employees from scratch
    let now = measure()
    let fails = 0
    // Fixed counts, not a clock: the same data must give the same schedule
    const tries = Math.min(40, Math.ceil(300 / (left.length || 1)))
    for (let t = 0; t < tries && fails < 15 && !now.complete && left.length; t++) {
      const keep = placed.map((x) => ({ ...x }))
      const needs = left.map((p) => p.need)
      const redo = new Set([0, 1, 2].slice(0, 1 + Math.floor(rand() * 3)).map(() => left[Math.floor(rand() * left.length)]))
      for (let n = placed.length - 1; n >= 0; n--) {
        const x = placed[n]
        if (!redo.has(x.p)) continue
        place(x.p, x.f, x.c, -1)
        placed.splice(n, 1)
      }
      redo.forEach((p) => (p.need = p.target))
      greedy([...redo])
      improve()
      const next = measure()
      fails = next.rank < now.rank ? 0 : fails + 1
      if (next.rank <= now.rank) {
        now = next
        continue
      }
      placed.forEach((x) => place(x.p, x.f, x.c, -1))
      placed.length = 0
      keep.forEach((x) => (place(x.p, x.f, x.c, 1), placed.push(x)))
      left.forEach((p, n) => (p.need = needs[n]))
    }
    exchange()
    now = measure()
    return { trial, placed, left, ...now }
  }

  const rotating = plans.some((p) => p.free.some((f) => f.turn))
  let best = null
  try {
    for (let r = 0; r < 20; r++) {
      const a = attempt(_seededRandom(1000 + r), rotating && r % 2 === 0)
      if (!best || a.rank < best.rank) best = a
      if (best.complete && r >= 4 && !groups.size) break // nothing missing: a few tries for balance are enough
    }
    data.shifts = best.trial // the rest validators read it
    best.left.forEach((p) => _addRemainder(p, best.placed, best.trial))
  } finally {
    data.shifts = saved
  }

  const result = best.trial
  if (!done(dates[6])) _staffSpecialSunday(dates[6], result, warnings)
  const rows = []
  best.left.forEach((p) => {
    const { emp } = p
    // Days left empty: rest (Sunday/closed days first, up to 2), then non-work
    const empty = dates.filter((ds) => isEmployed(emp, ds) && !result[key(emp, ds)] && !holidayNotRest(emp.vat, ds))
    // An empty cell of the days before stays empty and was a day off
    let rests = dates.filter((ds) => !specialSunday(ds) && (result[key(emp, ds)]?.type === 'AN' || (done(ds) && empty.includes(ds)))).length
    empty
      .filter((ds) => !done(ds))
      .sort((a, b) => (getOpenInterval(a) ? 1 : 0) - (getOpenInterval(b) ? 1 : 0) || b.localeCompare(a))
      .forEach((ds) => {
        const fullTime = Number(emp.weekWorkingHours || 40) >= 40
        result[key(emp, ds)] = { type: fullTime || rests < 2 || specialSunday(ds) ? 'AN' : 'ΜΕ' }
        if (!specialSunday(ds) && result[key(emp, ds)].type === 'AN') rests++
      })

    let hours = 0
    let credited = p.debt ? dailyMinutes(emp)[0] / 60 : 0
    let sunday = 0
    let { am, pm } = p.past
    dates.forEach((ds) => {
      if (!specialSunday(ds)) {
        const l = shiftLateness(result[key(emp, ds)], ds)
        if (l < 0) am++
        if (l > 0) pm++
      }
      const s = result[key(emp, ds)]
      if (specialSunday(ds)) sunday = shiftTotalHours(s)
      else if (isWorkingType(s)) hours += shiftTotalHours(s)
      // Empty = a holiday that took a working day. An open one only does so for 5-day staff.
      else if (isPaidOrUnpaidAbsence(s) || (!s && isEmployed(emp, ds) && holidayNotRest(emp.vat, ds) && (!getOpenInterval(ds) || Number(emp.weekWorkingDays || 5) >= 5))) credited += dailyMinutes(emp)[0] / 60
    })
    hours = Math.round(hours * 100) / 100
    credited = Math.round(credited * 100) / 100
    const contract = Number(emp.weekWorkingHours || 40)
    const name = employeeLabel(emp) || emp.vat
    if (p.need > 0) warnings.push(`${name}: δεν μπήκαν ${p.need} ημέρες εργασίας (ωράριο, διαθεσιμότητα, ρεπό ή αναπαύσεις)`)
    else if (hours && !p.leaving && Math.abs(hours + credited - contract) > 0.02)
      warnings.push(`${name}: ${hours} ώρες${credited ? ` + ${credited} άδεια/αργία/ρεπό Κυριακής` : ''} αντί για ${contract}`)
    const sides = dates.map((ds) => (specialSunday(ds) ? 0 : Math.sign(shiftLateness(result[key(emp, ds)], ds))))
    const m = sides.filter((x) => x < 0).length
    const e = sides.filter((x) => x > 0).length
    const can = (s) => p.free.some((f) => f.cands.some((c) => c.late * s > 0))
    // Not for whoever can only work the one or the other
    if (Math.abs(m - e) > 1 && can(-1) && can(1)) warnings.push(`${name}: ${m} πρωινές και ${e} απογευματινές μέσα στην εβδομάδα`)
    const turn = p.order.length ? result[key(emp, dates[p.order[0]])] : null
    if (p.order.length && hours && !p.leaving && !done(dates[p.order[0]]) && !(turn?.type === 'AN' || isNonWorkingType(turn)))
      warnings.push(`${name}: το κυλιόμενο ρεπό δεν μπήκε στη σειρά του (${DAY_ABBREV[p.order[0]]})`)
    const debtAfter = sundayRestDebt(emp.vat, monday, result)
    if (debtAfter && !debtAfter.ok) warnings.push(`${name}: ${sundayDebtText(debtAfter)}`)
    const hol = holidayRestStatus(emp.vat, monday, result)
    if (hol?.missing) warnings.push(`${name}: ${holidayRestText(hol)}`)
    rows.push({ emp, hours, credited, sunday, am, pm, sat: p.past.sat + (isWorkingType(result[key(emp, dates[5])]) ? 1 : 0), debt: !!p.debt, contract, cells: dates.map((ds) => result[key(emp, ds)]) })
  })

  if (getOpenInterval(dates[6]) && !data.employees.some((e) => isWorkingType(result[key(e, dates[6])])))
    warnings.push(`Κυ ${dates[6]}: ανοιχτά αλλά δεν μπήκε κανείς (σταθερά ρεπό, άδειες, διαθεσιμότητα ή αναπαύσεις)`)
  const planned = dates.filter((ds) => !done(ds))
  planned.forEach((ds) =>
    shortagesForDate(ds, result).forEach((s) =>
      warnings.push(`${DAY_ABBREV[_dowOf(ds)]} ${ds} ${shortageText(s)} — ${explainShortage(ds, s, result)}`),
    ),
  )
  groups.forEach((g, name) => {
    const list = planned.map((ds) => [ds, groupGaps(g.members, ds, result)]).filter(([, gaps]) => gaps.length)
    if (list.length) warnings.push(`Ομάδα ${name}, δεν υπάρχει κανείς: ${list.map(([ds, gaps]) => `${DAY_ABBREV[_dowOf(ds)]} ${groupGapsText(gaps)}`).join(' · ')}`)
  })
  const supply = _hoursSupply(dates, result)
  if (supply.need > supply.have && planned.some((ds) => shortagesForDate(ds, result).length))
    warnings.push(`Δεν φτάνουν οι ώρες της εβδομάδας: οι ζώνες χρειάζονται ${supply.need} ανθρωποώρες, οι συμβάσεις δίνουν ${supply.have}`)

  const shifts = {}
  data.employees.forEach((emp) =>
    dates.forEach((ds) => {
      const k = key(emp, ds)
      if (JSON.stringify(saved[k]) !== JSON.stringify(result[k])) shifts[k] = result[k] || null
    }),
  )
  return { shifts, warnings, rows, dates, anchors }
}

// The week after the given results: rests and fairness continue from them.
// data.shifts is only replaced while the (synchronous) generator runs.
function generateNextWeek(weekStart, opts, earlier) {
  const saved = data.shifts
  data.shifts = { ...saved }
  earlier.forEach((r) =>
    Object.entries(r.shifts).forEach(([k, s]) => {
      if (s) data.shifts[k] = s
      else delete data.shifts[k]
    }),
  )
  try {
    return generateWeek(parseISODateLocal(plusDaysISO(formatDate(getMonday(new Date(weekStart))), 7 * earlier.length)), {
      ...opts,
      anchors: Object.assign({}, ...[...earlier].reverse().map((r) => r.anchors)), // the first one counts
    })
  } finally {
    data.shifts = saved
  }
}

// Adds shifts of up to SUNDAY_FREE_HOURS on a special Sunday: first where people are
// missing, then everyone else available, spread evenly (staff 'min': only as needed).
// Whoever worked fewer special Sundays this year goes first. Never creates extra rest.
function _staffSpecialSunday(ds, result, warnings) {
  const special = specialSunday(ds)
  const open = special && getOpenInterval(ds)
  if (!open) return
  const req = requiredForDate(ds)
  // No people set: at least one person while the shop is open
  if (!req.some(Boolean)) _addInterval(req, open.start, open.end, 1)
  const dur = Math.min(SUNDAY_FREE_HOURS * 60, open.end - open.start)
  const starts = new Set([open.end - dur])
  for (let m = open.start; m + dur <= open.end; m += 30) starts.add(m)
  const shifts = [...starts]
    .filter((m) => m < DAY_MIN)
    .map((m) => ({ shift: { type: 'ΕΡΓ', start: _hhmm(m), end: _hhmm(m + dur) }, from: m }))
  const yearSundays = data.planning.specialSundays.filter((x) => x.date.slice(0, 4) === ds.slice(0, 4) && x.date < ds)
  const pool = data.employees
    .filter((emp) => isEmployed(emp, ds) && !result[`${emp.vat}_${ds}`])
    .map((emp) => ({
      emp,
      before: yearSundays.filter((x) => isWorkingType(data.shifts[`${emp.vat}_${x.date}`])).length,
    }))
    .sort((a, b) => a.before - b.before)
  const cov = coverageForDate(ds, result)
  const saved = data.shifts
  data.shifts = result // the rest validator reads data.shifts
  try {
    for (;;) {
      let best = null
      pool.forEach((p) =>
        shifts.forEach(({ shift, from }) => {
          // Bigger gaps weigh more, so the hours fill evenly; then the least staffed hours
          let gap = 0
          let load = 0
          for (let i = Math.ceil(from / SLOT_MIN); i < Math.floor((from + dur) / SLOT_MIN) && i < DAY_SLOTS; i++) {
            gap += Math.max(0, req[i] - cov[i])
            load += cov[i]
          }
          if (!gap && special.staff === 'min') return
          const gain = gap * 1000 - load
          if (best && (gain < best.gain || (gain === best.gain && p.before >= best.p.before))) return
          if (outsideAvailability(p.emp, shift, ds) || !validate11hRestBetweenDays(p.emp.vat, ds, shift).ok) return
          best = { p, shift, from, gain }
        }),
      )
      if (!best) break
      result[`${best.p.emp.vat}_${ds}`] = { ...best.shift }
      _addInterval(cov, best.from, best.from + dur, 1)
      pool.splice(pool.indexOf(best.p), 1)
    }
    // Nobody is left out silently
    if (special.staff !== 'min')
      pool.forEach(({ emp }) => {
        const free = shifts.some(({ shift }) => !outsideAvailability(emp, shift, ds))
        const why = emp.noOpenSundays
          ? 'στη φόρμα εργαζομένου έχει οριστεί ότι δεν εργάζεται Κυριακές λειτουργίας'
          : free
            ? '11ωρη ανάπαυση από τις διπλανές βάρδιες'
            : 'ώρες διαθεσιμότητας Κυριακής'
        warnings.push(`${employeeLabel(emp) || emp.vat}: δεν μπήκε Κυριακή ${ds} (${why})`)
      })
  } finally {
    data.shifts = saved
  }
}
