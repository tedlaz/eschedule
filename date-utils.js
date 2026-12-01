function getMonday(date) {
  const d = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  return new Date(d.setDate(diff))
}

function formatDate(date) {
  // Use local calendar date (not UTC ISO) to avoid off-by-one key mismatches
  const d = new Date(date)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatDisplayDate(date) {
  return date.toLocaleDateString('el-GR', { month: 'numeric', day: 'numeric', year: 'numeric' })
}

// "2027-02-01" → "01/02/2027", "2027-02" → "02/2027"
function isoToGreek(iso) {
  return String(iso || '').split('-').reverse().join('/')
}

// "1/2/2027", "1-2-27", "01022027" → "2027-02-01"; with month "2/2027" → "2027-02".
// '' stays '', null = not a date
function greekToIso(text, month = false) {
  const s = String(text || '').trim()
  if (!s) return ''
  const p = /^\d+$/.test(s)
    ? s.match(month ? /^(\d{2})(\d{4})$/ : /^(\d{2})(\d{2})(\d{4})$/)
    : s.match(month ? /^(\d{1,2})[\/.\- ](\d{4}|\d{2})$/ : /^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4}|\d{2})$/)
  if (!p) return null
  const [d, m, y] = month ? [1, Number(p[1]), p[2]] : [Number(p[1]), Number(p[2]), p[3]]
  const year = Number(y.length === 2 ? `20${y}` : y)
  const date = new Date(year, m - 1, d)
  if (year < 1900 || date.getFullYear() !== year || date.getMonth() !== m - 1 || date.getDate() !== d) return null
  return formatDate(date).slice(0, month ? 7 : 10)
}

function getWeekKey() {
  return formatDate(currentWeekStart)
}

function autoDetectGreekHolidaysForWeek(weekStart) {
  if (typeof greekAllHolidaysForYear !== 'function') return []
  const years = new Set()
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    years.add(d.getFullYear())
  }
  const allHolidays = []
  years.forEach((yr) => allHolidays.push(...greekAllHolidaysForYear(yr)))
  const indices = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    const dStr = formatDate(d)
    if (allHolidays.some((h) => formatDate(h) === dStr)) indices.push(i)
  }
  return indices
}

function getHolidayName(dateStr) {
  const custom = data.customHolidayNames?.[dateStr]
  if (custom) return custom
  if (typeof greekHolidayNameForDate === 'function') return greekHolidayNameForDate(dateStr) || ''
  return ''
}

function getHolidaysForWeek() {
  const weekKey = getWeekKey()
  if (!data.weekHolidays[weekKey]) {
    data.weekHolidays[weekKey] = autoDetectGreekHolidaysForWeek(currentWeekStart)
  }
  return data.weekHolidays[weekKey]
}

function getRestDaysForEmployee(employeeId) {
  const emp = data.employees.find((e) => String(e.vat) === String(employeeId))
  return emp?.restDays || [5, 6] // default: Saturday, Sunday; [] = rotating rest days
}

function parseISODateLocal(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
function formatISODateLocal(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function getWeekKeyFromDateStr(dateStr) {
  const d = parseISODateLocal(dateStr)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1) // Monday-first
  d.setDate(diff)
  return formatISODateLocal(d)
}

function normalizeDateInput(value) {
  // Excel serial date number (e.g. 46055 → 2026-02-02)
  if (typeof value === 'number' && value > 30000 && value < 100000) {
    const d = new Date(Date.UTC(1899, 11, 30 + value))
    const yy = d.getUTCFullYear()
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(d.getUTCDate()).padStart(2, '0')
    return `${yy}-${mm}-${dd}`
  }
  const s = String(value || '').trim()
  if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  // Also handle stringified Excel serial numbers
  if (/^\d{5}$/.test(s)) {
    const num = Number(s)
    const d = new Date(Date.UTC(1899, 11, 30 + num))
    const yy = d.getUTCFullYear()
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(d.getUTCDate()).padStart(2, '0')
    return `${yy}-${mm}-${dd}`
  }
  const m1 = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/)
  if (m1) {
    const dd = String(Number(m1[1])).padStart(2, '0')
    const mm = String(Number(m1[2])).padStart(2, '0')
    const yy = m1[3]
    return `${yy}-${mm}-${dd}`
  }
  const m2 = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/)
  if (m2) {
    const yy = m2[1]
    const mm = String(Number(m2[2])).padStart(2, '0')
    const dd = String(Number(m2[3])).padStart(2, '0')
    return `${yy}-${mm}-${dd}`
  }
  return s.slice(0, 10)
}
