function mergeImportedState(baseState, incomingState) {
  const base = normalizeLoadedState(baseState || {})
  const incoming = normalizeLoadedState(incomingState || {})

  const byVat = new Map()
  ;(base.employees || []).forEach((e) => byVat.set(String(e.vat), { ...e }))
  ;(incoming.employees || []).forEach((e) => byVat.set(String(e.vat), { ...byVat.get(String(e.vat)), ...e }))

  return {
    ...base,
    companyName: incoming.companyName || base.companyName || '',
    customHolidayNames: { ...(base.customHolidayNames || {}), ...(incoming.customHolidayNames || {}) },
    employees: [...byVat.values()], // known ones keep the user's order, new ones follow
    weekHolidays: { ...(base.weekHolidays || {}), ...(incoming.weekHolidays || {}) },
    shifts: { ...(base.shifts || {}), ...(incoming.shifts || {}) },
    ...(incoming.planning || base.planning ? { planning: incoming.planning || base.planning } : {}),
  }
}

function importSchedule() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,.xlsx,.xls'
  input.multiple = true
  input.onchange = async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return

    const hasXlsx = files.some((f) => {
      const n = f.name.toLowerCase()
      return n.endsWith('.xlsx') || n.endsWith('.xls')
    })

    if (hasXlsx) {
      try {
        for (const file of files) {
          const n = file.name.toLowerCase()
          if (n.endsWith('.xlsx') || n.endsWith('.xls')) {
            await importXlsxScheduleFile(file)
          }
        }
      } catch (err) {
        console.error(err)
        alert('Σφάλμα εισαγωγής XLSX: ' + err.message)
      }
      return
    }

    try {
      const states = []
      for (const file of files) states.push(parseStateFile(await file.text(), file.name))
      openImportModal(files, states)
    } catch (err) {
      console.error(err)
      alert(err.message)
    }
  }
  input.click()
}

// A file comes from outside: anything that does not look like a schedule is refused whole,
// before the data in memory is touched. Throws a message for the user.
function parseStateFile(text, name) {
  const bad = (why) => new Error(`Το αρχείο «${name}» δεν φορτώθηκε: ${why}. Τα δεδομένα σας δεν άλλαξαν.`)
  let s
  try {
    s = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw bad('δεν είναι έγκυρο JSON')
  }
  if (!s || !Array.isArray(s.employees)) throw bad('δεν είναι αρχείο προγράμματος eSchedule')
  if (!s.employees.every((e) => e && /^[\p{L}\p{N}_-]+$/u.test(String(e.vat ?? '')))) throw bad('υπάρχει εργαζόμενος με μη έγκυρο ΑΦΜ')
  const shifts = s.shifts || {}
  if (typeof shifts !== 'object' || Array.isArray(shifts)) throw bad('οι βάρδιες δεν διαβάζονται')
  const time = (t) => isValidTime24h(String(t))
  for (const [k, v] of Object.entries(shifts)) {
    const work = ['ΕΡΓ', 'ΤΗΛ'].includes(v?.type)
    const times = !work || (time(v.start) && time(v.end) && (!(v.start2 && v.end2) || (time(v.start2) && time(v.end2))))
    if (!/^[\p{L}\p{N}_-]+_\d{4}-\d{2}-\d{2}$/u.test(normalizeShiftKey(k)) || !/^[\p{L}\p{N}_-]+$/u.test(String(v?.type ?? '')) || !times)
      throw bad(`μη έγκυρη εγγραφή (${k})`)
  }
  return normalizeLoadedState(s)
}

let _importStates = null // what the dialog is asking about

function openImportModal(files, states) {
  _importStates = states
  const shifts = states.flatMap((s) => Object.keys(s.shifts))
  const days = shifts.map((k) => k.slice(-10)).sort()
  const day = (ds) => formatDisplayDate(parseISODateLocal(ds))
  const people = new Set(states.flatMap((s) => s.employees.map((e) => String(e.vat)))).size
  document.getElementById('importInfo').textContent =
    `${files.map((f) => f.name).join(', ')}: ${people} εργαζόμενοι, ${shifts.length} εγγραφές${days.length ? ` (${day(days[0])} – ${day(days[days.length - 1])})` : ''}`
  document.getElementById('importNow').textContent = `Τώρα υπάρχουν: ${data.employees.length} εργαζόμενοι, ${Object.keys(data.shifts).length} εγγραφές.`
  document.getElementById('importModal').classList.add('active')
}

async function applyImport(replace) {
  if (!_importStates) return
  // Several files are joined in both cases
  let next = replace ? _importStates[0] : normalizeLoadedState(data)
  for (const s of replace ? _importStates.slice(1) : _importStates) next = mergeImportedState(next, s)
  const days = _importStates.flatMap((s) => Object.keys(s.shifts).map((k) => k.slice(-10))).sort()
  _importStates = null
  if (replace) _loadFailed = false // a chosen file takes the place of what could not be read
  data = next
  selectedCells = []
  _generatorUndo = null
  // Show a week that has something, the last one when the current view has nothing
  const shown = Array.from({ length: 7 }, (_, i) => plusDaysISO(formatDate(viewStart || new Date()), i))
  if (days.length && !days.some((d) => shown.includes(d))) {
    currentWeekStart = getMonday(parseISODateLocal(days[days.length - 1]))
    viewStart = new Date(currentWeekStart)
  }
  await saveData()
  closeModal('importModal')
  closeModal('scheduleModal')
  updateSelectionUI()
  renderAll()
}

async function importXlsxScheduleFile(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '' })
  if (!rows.length) throw new Error('Το αρχείο είναι κενό.')

  // Map column names (case-insensitive, trimmed)
  const colMap = (row) => {
    const norm = {}
    Object.keys(row).forEach((k) => {
      norm[k.trim().toLowerCase()] = row[k]
    })
    return norm
  }

  const vatAliases = ['αφμ', 'afm', 'vat', 'α.φ.μ.']
  const nameAliases = ['όνομα', 'ονομα', 'firstname', 'first_name', 'name']
  const surnameAliases = ['επώνυμο', 'επωνυμο', 'surname', 'lastname', 'last_name']
  const dateAliases = ['ημ/νια', 'ημ/νία', 'ημερομηνια', 'ημερομηνία', 'date', 'day']
  const occupAliases = ['απασχόληση', 'απασχοληση', 'occupation', 'shift', 'τύπος', 'τυπος']

  const findCol = (normRow, aliases) => {
    // Exact match first
    for (const a of aliases) {
      if (a in normRow) return normRow[a]
    }
    // Partial match: column key contains alias (e.g. "παραρτ αφμ" contains "αφμ")
    for (const a of aliases) {
      for (const k of Object.keys(normRow)) {
        if (k.includes(a)) return normRow[k]
      }
    }
    return undefined
  }

  // Parse rows into shifts and employee info
  const employeeMap = new Map() // vat -> {nickName, vat}
  const shiftMap = {} // key: vat_YYYY-MM-DD -> shift object

  const workRe = /(?:ΕΡΓΑΣΙΑ|ΕΡΓΑΣΊΑ|ΕΡΓ|WORK)\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/i
  const restRe = /ΑΝΑΠΑΥΣΗ|ΡΕΠΟ|REST|ΑΝ[\s/]|^ΑΝ$/i

  for (const raw of rows) {
    const r = colMap(raw)
    const vat = String(findCol(r, vatAliases) ?? '').trim()
    if (!vat) continue

    const firstName = String(findCol(r, nameAliases) ?? '').trim()
    const surname = String(findCol(r, surnameAliases) ?? '').trim()
    const dateRaw = String(findCol(r, dateAliases) ?? '').trim()
    const occup = String(findCol(r, occupAliases) ?? '').trim()

    if (!dateRaw || !occup) continue

    // Normalize date
    const dateStr = normalizeDateInput(dateRaw)
    if (!dateStr || dateStr.length < 8) continue

    // Store employee info
    if (!employeeMap.has(vat)) {
      const nick = surname && firstName ? `${surname} ${firstName}` : surname || firstName || vat
      employeeMap.set(vat, { vat, nickName: nick })
    }

    // Parse occupation
    const shiftKey = `${vat}_${dateStr}`
    const workMatch = occup.match(workRe)
    if (workMatch) {
      shiftMap[shiftKey] = {
        type: 'ΕΡΓ',
        start: workMatch[1].padStart(5, '0'),
        end: workMatch[2].padStart(5, '0'),
      }
    } else if (restRe.test(occup)) {
      shiftMap[shiftKey] = { type: 'AN' }
    }
    // Unknown occupation types are silently skipped
  }

  if (!employeeMap.size) throw new Error('Δεν βρέθηκαν εγγραφές με ΑΦΜ στο αρχείο.')

  // Build incoming state with defaults for new employees only:
  // known ones keep their contract and planning settings
  const known = new Set(data.employees.map((e) => String(e.vat)))
  const incomingEmployees = [...employeeMap.values()].filter((e) => !known.has(e.vat)).map((e) => ({
    vat: e.vat,
    nickName: e.nickName,
    weekWorkingHours: 40,
    weekWorkingDays: 5,
  }))

  const incomingState = {
    employees: incomingEmployees,
    shifts: shiftMap,
  }

  // Merge into existing data
  data = mergeImportedState(data, incomingState)
  await clearPersistedState()
  await saveData()

  // Navigate to the first week in the imported data
  const dates = Object.keys(shiftMap)
    .map((k) => k.split('_')[1])
    .filter(Boolean)
    .sort()
  if (dates.length) {
    currentWeekStart = getMonday(new Date(dates[0]))
    if (typeof viewStart !== 'undefined') viewStart = new Date(currentWeekStart)
  }
  renderAll()

  const empCount = employeeMap.size
  const shiftCount = Object.keys(shiftMap).length
  alert(`Εισαγωγή ολοκληρώθηκε: ${empCount} εργαζόμενοι, ${shiftCount} βάρδιες.`)
}

// Multi-cell selection handlers
