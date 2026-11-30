const STORAGE_KEY = 'eschedule_state_v1'
const IDB_NAME = 'eschedule_db'
const IDB_STORE = 'kv'
const IDB_KEY = 'state'

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idbSetState(payload) {
  const db = await idbOpen()
  await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(payload, IDB_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

async function idbGetState() {
  const db = await idbOpen()
  const val = await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly')
    const req = tx.objectStore(IDB_STORE).get(IDB_KEY)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  db.close()
  return val
}

async function clearPersistedState() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {}
  try {
    const db = await idbOpen()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).clear() // every key
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {}
}

async function resetAllData() {
  if (
    !confirm('Να διαγραφούν ΟΛΑ τα δεδομένα (εργαζόμενοι, βάρδιες, αργίες) και να ξεκινήσετε από την αρχή;')
  )
    return
  await clearPersistedState()
  _loadFailed = false
  data = normalizeLoadedState({})
  currentWeekStart = getMonday(new Date())
  selectedCells = []
  renderAll()
}

function normalizeShiftKey(rawKey) {
  const m = String(rawKey || '').match(/^(.+?)_(.+)$/)
  if (!m) return String(rawKey || '').trim()
  const vat = String(m[1] || '').trim()
  const day = normalizeDateInput(m[2])
  return `${vat}_${day}`
}

function shiftTypePriority(shift) {
  if (isWorkingType(shift)) return 4
  if (shift && isAbsenceType(shift.type) && isPaidAbsenceType(shift.type)) return 3
  if (shift && isAbsenceType(shift.type)) return 2
  if (
    shift &&
    (String(shift.type).trim() === 'AN' ||
      String(shift.type).trim() === 'ΜΕ' ||
      String(shift.type).trim() === 'ME')
  )
    return 1
  return 0
}

function sanitizeStateForPersist(state) {
  // Every way of storing the state passes from here (saveData, beforeunload)
  if (_loadFailed) throw new Error('not stored: the saved data could not be loaded')
  const out = { ...state }

  out.employees = (state.employees || []).map((e) => ({
    vat: String(e.vat || '').trim(),
    nickName: String(e.nickName || '').trim(),
    weekWorkingHours: Number(e.weekWorkingHours || 40),
    weekWorkingDays: Number(e.weekWorkingDays || 5),
    ...employeePlanningFields(e),
  }))

  const normalizedShiftEntries = []
  const shiftKeyRe = /^(.+?)_(\d{4}-\d{2}-\d{2})$/

  Object.entries(state.shifts || {}).forEach(([k, v]) => {
    const t = String(v?.type || '').trim()
    if (!t) return

    let clean = null
    if (['ΕΡΓ', 'ΤΗΛ'].includes(t)) {
      clean = { type: t, start: String(v.start || '09:00'), end: String(v.end || '17:00') }
      if (v.start2 && v.end2) {
        clean.start2 = String(v.start2)
        clean.end2 = String(v.end2)
        clean.type2 = String(v.type2 || t) === 'ΤΗΛ' ? 'ΤΗΛ' : 'ΕΡΓ'
      }
    } else if (t === 'AN') {
      clean = { type: 'AN' }
    } else if (String(t) === 'ΜΕ' || String(t) === 'ME') {
      clean = { type: 'ΜΕ' }
    } else {
      // Keep any configured/custom absence types (do not drop unknown types)
      clean = v?.reason ? { type: t, reason: String(v.reason) } : { type: t }
    }

    if (v.locked === true) clean.locked = true

    const m = String(k).match(shiftKeyRe)
    const vat = m ? m[1] : ''
    const day = m ? m[2] : ''
    const week = day ? getWeekKeyFromDateStr(day) : ''
    const nk = normalizeShiftKey(k)
    const mk = String(nk).match(/^(.+?)_(\d{4}-\d{2}-\d{2})$/)
    const nvat = mk ? mk[1] : vat
    const nday = mk ? mk[2] : day
    const nweek = nday ? getWeekKeyFromDateStr(nday) : week
    normalizedShiftEntries.push({
      key: nk,
      value: clean,
      vat: nvat,
      day: nday,
      week: nweek,
    })
  })

  const fixedRest = (e) => getRestDaysForEmployee(e.vat).includes((parseISODateLocal(e.day).getDay() + 6) % 7)

  // Keep only weeks with something entered, to keep JSON small. Rest on a fixed rest day
  // does not count: it is filled in again whenever the week is shown.
  const activeWeeks = new Set(normalizedShiftEntries.filter((e) => e.week && (e.value.type !== 'AN' || e.value.locked || !fixedRest(e))).map((e) => e.week))

  const cleanShifts = {}
  normalizedShiftEntries
    .filter((e) => e.week && activeWeeks.has(e.week))
    .sort((a, b) => {
      if (a.week !== b.week) return a.week.localeCompare(b.week)
      if (a.day !== b.day) return a.day.localeCompare(b.day)
      if (a.vat !== b.vat) return String(a.vat).localeCompare(String(b.vat))
      return String(a.key).localeCompare(String(b.key))
    })
    .forEach((e) => {
      const existing = cleanShifts[e.key]
      if (!existing || shiftTypePriority(e.value) >= shiftTypePriority(existing)) cleanShifts[e.key] = e.value
    })

  const sortObjectByDateKey = (obj) => {
    const outObj = {}
    Object.keys(obj || {})
      .sort((a, b) => String(a).localeCompare(String(b)))
      .forEach((k) => {
        outObj[k] = obj[k]
      })
    return outObj
  }

  const filterWeekMapToActive = (obj) => {
    const outObj = {}
    Object.keys(obj || {})
      .filter((wk) => activeWeeks.has(String(wk)))
      .sort((a, b) => String(a).localeCompare(String(b)))
      .forEach((wk) => {
        outObj[wk] = obj[wk]
      })
    return outObj
  }

  out.shifts = cleanShifts
  // Keep weekHolidays for active weeks AND for any week that has at least one holiday
  // (manual or auto-detected), so holidays are not wiped on weeks without working shifts.
  const rawHolidays = state.weekHolidays || {}
  const filteredHolidays = {}
  Object.keys(rawHolidays)
    .sort((a, b) => String(a).localeCompare(String(b)))
    .forEach((wk) => {
      const entries = rawHolidays[wk]
      if (activeWeeks.has(String(wk)) || (Array.isArray(entries) && entries.length > 0)) {
        filteredHolidays[wk] = entries
      }
    })
  out.weekHolidays = filteredHolidays
  // Persist custom holiday names, keeping only entries with a non-empty name
  const rawCustomNames = state.customHolidayNames || {}
  const cleanCustomNames = {}
  Object.keys(rawCustomNames)
    .sort()
    .forEach((k) => {
      const v = String(rawCustomNames[k] || '').trim()
      if (v) cleanCustomNames[k] = v
    })
  out.customHolidayNames = cleanCustomNames
  out.companyName = String(state.companyName || '')
  out.__meta = { savedAt: Date.now() }
  delete out.weekRestDays
  delete out.weekEmployeeSettings
  delete out.payrollRules
  delete out.defaultEmployeeSettings

  return out
}

let _loadFailed = false // what is in memory is not the user's data: it must never be stored

async function saveData() {
  try {
    ensureRestShiftsForWeek(currentWeekStart)
    data = sanitizeStateForPersist(data)
    const payload = JSON.stringify(data)
    localStorage.setItem(STORAGE_KEY, payload)
    try {
      await idbSetState(payload)
    } catch {}
  } catch (err) {
    console.error('Failed to save state to localStorage', err)
  }
}

function normalizeLoadedState(loaded) {
  // Normalize shifts to target schema:
  // - working/teleworking => {type,start,end}
  // - rest/holiday/sick/other => {type[,reason]}
  if (loaded.shifts) {
    const normalizedShifts = {}
    Object.entries(loaded.shifts || {}).forEach(([k, v]) => {
      const nk = normalizeShiftKey(k)
      const t = String(v?.type || '').trim()
      if (!t) return

      if (['ΕΡΓ', 'ΤΗΛ'].includes(t)) {
        const cand = {
          type: t,
          start: String(v?.start || '09:00'),
          end: String(v?.end || '17:00'),
        }
        if (v?.start2 && v?.end2) {
          cand.start2 = String(v.start2)
          cand.end2 = String(v.end2)
          cand.type2 = String(v?.type2 || t) === 'ΤΗΛ' ? 'ΤΗΛ' : 'ΕΡΓ'
        }
        if (v?.locked === true) cand.locked = true
      if (!normalizedShifts[nk] || shiftTypePriority(cand) >= shiftTypePriority(normalizedShifts[nk]))
          normalizedShifts[nk] = cand
        return
      }

      if (t === 'AN') {
        const cand = { type: 'AN' }
        if (v?.locked === true) cand.locked = true
      if (!normalizedShifts[nk] || shiftTypePriority(cand) >= shiftTypePriority(normalizedShifts[nk]))
          normalizedShifts[nk] = cand
        return
      }

      if (String(t) === 'ΜΕ' || String(t) === 'ME') {
        const cand = { type: 'ΜΕ' }
        if (v?.locked === true) cand.locked = true
      if (!normalizedShifts[nk] || shiftTypePriority(cand) >= shiftTypePriority(normalizedShifts[nk]))
          normalizedShifts[nk] = cand
        return
      }

      // Keep any configured/custom absence types (do not drop unknown types)
      const r = String(v?.reason || '').trim()
      const cand = r ? { type: t, reason: r } : { type: t }
      if (v?.locked === true) cand.locked = true
      if (!normalizedShifts[nk] || shiftTypePriority(cand) >= shiftTypePriority(normalizedShifts[nk]))
        normalizedShifts[nk] = cand
    })
    loaded.shifts = normalizedShifts
  }

  if (loaded.employees) {
    loaded.employees = loaded.employees.map((emp) => ({
      vat: String(emp.vat || '').trim(),
      nickName: String(emp.nickName || '').trim(),
      weekWorkingHours: Number(emp.weekWorkingHours ?? emp.workingHours ?? 40),
      weekWorkingDays: Number(emp.weekWorkingDays ?? 5),
      ...employeePlanningFields(emp),
    }))
  }
  return {
    employees: loaded.employees || [],
    weekHolidays: loaded.weekHolidays || {},
    customHolidayNames: loaded.customHolidayNames || {},
    companyName: String(loaded.companyName || ''),
    shifts: loaded.shifts || {},
    ...(loaded.planning ? { planning: normalizePlanning(loaded.planning) } : {}),
  }
}

function pickBestSnapshot(candidates) {
  const parsed = candidates
    .map((raw) => {
      try {
        return raw ? JSON.parse(raw) : null
      } catch {
        return null
      }
    })
    .filter(Boolean)
  if (!parsed.length) return {}

  parsed.sort((a, b) => {
    const ta = Number(a?.__meta?.savedAt || 0)
    const tb = Number(b?.__meta?.savedAt || 0)
    if (ta !== tb) return tb - ta
    const sa = Number((a?.employees?.length || 0) + Object.keys(a?.shifts || {}).length)
    const sb = Number((b?.employees?.length || 0) + Object.keys(b?.shifts || {}).length)
    return sb - sa
  })
  return parsed[0]
}

async function loadData() {
  try {
    const localPrimary = localStorage.getItem(STORAGE_KEY)
    const localBackup = null
    let idbRaw = null
    try {
      idbRaw = await idbGetState()
    } catch {}

    const loaded = pickBestSnapshot([localPrimary, idbRaw])
    data = normalizeLoadedState(loaded)

    // self-heal all backends with chosen snapshot
    const payload = JSON.stringify(sanitizeStateForPersist(data))
    localStorage.setItem(STORAGE_KEY, payload)
    try {
      await idbSetState(payload)
    } catch {}
  } catch (err) {
    console.error('Failed to load state from storage', err)
    _loadFailed = true
    data = normalizeLoadedState({})
    alert('Τα αποθηκευμένα δεδομένα δεν μπόρεσαν να φορτωθούν. Δεν έχουν πειραχτεί, και για να μη χαθούν δεν θα αποθηκευτεί τίποτα από αυτό το παράθυρο.')
  }
}
