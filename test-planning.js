// node test-planning.js — loads the app's global scripts in a vm, no framework.
const fs = require('fs')
const vm = require('vm')
const assert = require('assert')

// Browsers cache each file on its own, so a new page could meet an old script. Every local
// file in index.html carries ?v=<hash of all of them>.  node test-planning.js --stamp  renews it.
const PAGE = `${__dirname}/index.html`
const ASSET = /((?:src|href)="([\w.-]+\.(?:js|css)))(?:\?v=(\w+))?"/g
const assets = (html) => [...html.matchAll(ASSET)].map(([, , file, v]) => ({ file, v }))
const assetsVersion = (html) => {
  const h = require('crypto').createHash('sha1')
  // Line endings differ between machines, the version must not
  assets(html).forEach(({ file }) => h.update(file + fs.readFileSync(__dirname + '/' + file, 'latin1').split('\r\n').join('\n')))
  return h.digest('hex').slice(0, 10)
}
if (process.argv.includes('--stamp')) {
  const html = fs.readFileSync(PAGE, 'utf8')
  const v = assetsVersion(html)
  fs.writeFileSync(PAGE, html.replace(ASSET, (m, start) => start + '?v=' + v + '"'))
  console.log('stamped', v)
}

const el = () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {}, querySelector: () => null })
const ctx = { console, document: { getElementById: () => null, createElement: el }, alert() {}, XLSX: {} }
ctx.window = ctx
ctx.confirm = (msg) => (ctx.asked.push(msg), ctx.answer)
ctx.asked = []
ctx.answer = true
ctx.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
vm.createContext(ctx)
for (const f of ['config', 'adeies', 'argies', 'app-state', 'date-utils', 'data-storage', 'payroll', 'hours-calc',
  'shift-helpers', 'employees', 'shifts', 'planning', 'schedule', 'timeline', 'import-data',
  'print-schedule', 'grid', 'selection', 'planning-ui'])
  vm.runInContext(fs.readFileSync(`${__dirname}/${f}.js`, 'utf8'), ctx, { filename: `${f}.js` })
const run = (code) => vm.runInContext(code, ctx)
const plain = (x) => JSON.parse(JSON.stringify(x))
const setData = (d) => {
  ctx.__d = { employees: [], companyName: '', weekHolidays: {}, customHolidayNames: {}, shifts: {}, ...d }
  run('data = __d; currentWeekStart = parseISODateLocal("2026-06-08")')
}
const hours = (open = '09:00', close = '21:00', sunday = null) => {
  const h = {}
  for (let i = 0; i < 6; i++) h[i] = { open, close }
  h[6] = sunday
  return h
}
const planning = (o = {}) => plain(ctx.normalizePlanning({ hours: hours(), ...o }))
const erg = (start, end, x = {}) => ({ type: 'ΕΡΓ', start, end, ...x })
const MON = '2026-06-08' // a week without public holidays
const monday = () => ctx.parseISODateLocal(MON)
const emps = (n, x = {}) =>
  Array.from({ length: n }, (_, i) => ({ vat: `10000000${i}`, nickName: `E${i}`, weekWorkingHours: 40, weekWorkingDays: 5, restDays: [], ...x }))
// Hours of the week per category, as the summary adds them
const weekBuckets = (vat) => {
  const sum = {}
  ctx._roundRobinWeek(vat, monday()).days.forEach((d) => Object.entries(d.buckets).forEach(([k, v]) => (sum[k] = Math.round(((sum[k] || 0) + v) * 100) / 100)))
  return sum
}
const dates = Array.from({ length: 7 }, (_, i) => ctx.plusDaysISO(MON, i))

const tests = {
  'hours: boundaries, closed day, telework, not configured'() {
    setData({ planning: planning() })
    assert(!ctx.outsideHours(erg('09:00', '21:00'), MON))
    assert(ctx.outsideHours(erg('08:45', '17:00'), MON))
    assert(ctx.outsideHours(erg('13:00', '21:15'), MON))
    assert(ctx.outsideHours({ type: 'ΤΗΛ', start: '08:00', end: '16:00' }, MON))
    assert(ctx.outsideHours(erg('10:00', '14:00'), '2026-06-14'))
    assert(ctx.outsideHours(erg('09:00', '13:00', { start2: '18:00', end2: '22:00' }), MON))
    assert(!ctx.outsideHours({ type: 'AN' }, '2026-06-14'))
    setData({})
    assert(!ctx.outsideHours(erg('03:00', '05:00'), MON))
  },
  'hours: after midnight and 24h business'() {
    setData({ planning: planning({ hours: hours('18:00', '02:00') }) })
    assert(!ctx.outsideHours(erg('18:00', '02:00'), MON))
    assert(ctx.outsideHours(erg('18:00', '02:30'), MON))
    setData({ planning: planning({ hours: hours('00:00', '00:00') }) })
    assert(!ctx.outsideHours(erg('22:00', '06:00'), MON))
    assert(ctx.outsideHours(erg('22:00', '06:00'), '2026-06-13'), 'Saturday night runs into closed Sunday')
  },
  'hours: periods and holidays'() {
    const p = (from, to) => ({ name: 'x', from, to, hours: hours('08:00', '23:00') })
    setData({ planning: planning({ periods: [p('2026-06-08', '2026-06-10')] }) })
    assert(!ctx.outsideHours(erg('08:00', '16:00'), '2026-06-10'))
    assert(ctx.outsideHours(erg('08:00', '16:00'), '2026-06-11'))
    const xmas = '2026-12-25'
    setData({ planning: planning() })
    assert.strictEqual(ctx.getOpenInterval(xmas), null)
    setData({ planning: planning({ closedOnHolidays: false }) })
    assert(ctx.getOpenInterval(xmas))
    setData({ planning: planning({ periods: [p('2026-12-20', '2026-12-31')] }) })
    assert.strictEqual(ctx.getOpenInterval(xmas), null)
    setData({ planning: planning({ periods: [p(xmas, xmas)] }) })
    assert(ctx.getOpenInterval(xmas), 'single-day period overrides the holiday')
  },
  'confirm: one question for many cells, cancel is respected'() {
    setData({ planning: planning(), employees: emps(2) })
    ctx.asked = []
    const items = dates.map((dateStr) => ({ vat: '100000000', dateStr, shift: erg('06:00', '14:00') }))
    ctx.answer = false
    assert.strictEqual(ctx.confirmPlanning(items), false)
    assert.strictEqual(ctx.asked.length, 1)
    ctx.answer = true
    assert.strictEqual(ctx.confirmPlanning(items), true)
    ctx.asked = []
    assert.strictEqual(ctx.confirmPlanning([{ vat: '100000000', dateStr: MON, shift: erg('09:00', '17:00') }]), true)
    assert.strictEqual(ctx.asked.length, 0)
  },
  'availability'() {
    const e = { availability: { 0: { start: '10:00', end: '18:00' }, 1: null } }
    assert(!ctx.outsideAvailability(e, erg('10:00', '18:00'), MON))
    assert(ctx.outsideAvailability(e, erg('09:00', '17:00'), MON))
    assert(ctx.outsideAvailability(e, erg('10:00', '18:00'), dates[1]))
    assert(!ctx.outsideAvailability(e, erg('01:00', '05:00'), dates[2]))
  },
  'storage: round trip keeps planning, old data stays as it was'() {
    const pl = planning({
      periods: [{ name: 'Π', from: MON, to: dates[6], hours: hours() }],
      demand: [{ days: [5], start: '10:00', end: '14:00', min: 3, from: MON }],
    })
    const e = emps(1, { availability: { 0: { start: '09:00', end: '15:00' }, 2: null } })
    setData({ planning: pl, employees: plain(e) })
    const back = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist(run('data')))))
    assert.deepStrictEqual(back.planning, pl)
    assert.deepStrictEqual(back.employees, e)
    const old = plain(ctx.normalizeLoadedState({ employees: [{ vat: '1', nickName: 'a' }] }))
    assert(!('planning' in old))
    assert.deepStrictEqual(Object.keys(old.employees[0]), ['vat', 'nickName', 'weekWorkingHours', 'weekWorkingDays'])
    const merged = plain(ctx.mergeImportedState(back, { employees: [{ vat: e[0].vat, nickName: 'ν' }] }))
    assert.deepStrictEqual(merged.planning, pl)
    assert.deepStrictEqual(merged.employees[0].availability, e[0].availability)
  },
  'summary: an open Sunday is premium only'() {
    const SUN = dates[6]
    const go = (special, hoursWeek, sun, rest) => {
      const e = emps(1, rest ? { restDays: rest } : {})
      if (!rest) delete e[0].restDays
      const shifts = Object.fromEntries(dates.slice(0, hoursWeek / 8).map((ds) => ['100000000_' + ds, erg('09:00', '17:00')]))
      shifts['100000000_' + SUN] = sun
      setData({ employees: e, shifts, planning: planning(special ? { specialSundays: [{ date: SUN, open: '10:00', close: '20:00', min: 0 }] } : {}) })
      const a = weekBuckets('100000000')
      return [a.within_work_day, a.ye_work_day, a.within_sunday_day, a.ye_sunday_day, a.yp_sunday_day]
    }
    for (const rest of [undefined, [], [6]]) assert.deepStrictEqual(go(true, 40, erg('10:00', '15:00'), rest), [40, 0, 5, 0, 0])
    assert.deepStrictEqual(go(true, 40, erg('10:00', '19:30')), [40, 0, 8, 1, 0.5], 'daily limits still hold')
    assert.deepStrictEqual(go(false, 40, erg('10:00', '15:00')), [40, 0, 0, 5, 0], 'other Sundays as before')
    // A month that ends inside the week: August's open Sunday takes nothing from July's contract
    const july = (special) => {
      setData({ employees: emps(1), shifts: { '100000000_2026-07-27': erg('09:00', '17:00'), '100000000_2026-08-02': erg('10:00', '15:00') }, planning: planning(special ? { specialSundays: [{ date: '2026-08-02', open: '10:00', close: '20:00', min: 0 }] } : {}) })
      const m = ctx._renderFoldingSummary('2026-07').match(/Σύνολο<\/td><td[^>]*>([\d.]+)/)
      return Number(m[1])
    }
    assert.deepStrictEqual([july(true), july(false)], [40, 35])
  },
  'moveShift: move, swap, copy, refusals change nothing'() {
    const k = (i, d) => '10000000' + i + '_' + dates[d]
    const at = (i, d) => ({ vat: '10000000' + i, dateStr: dates[d] })
    const go = (shifts, a, b, copy, x = {}) => {
      setData({ employees: emps(3), shifts: plain(shifts), ...x })
      ctx.asked.length = 0
      const before = JSON.stringify(run('data').shifts)
      const r = ctx.moveShift(a, b, copy)
      if (r !== '') assert.strictEqual(JSON.stringify(run('data').shifts), before, 'refused: untouched')
      return [r, plain(run('data').shifts)]
    }
    const W = erg('09:00', '17:00')
    const V = erg('13:00', '21:00')
    assert.deepStrictEqual(go({ [k(0, 0)]: W }, at(0, 0), at(0, 3)), ['', { [k(0, 3)]: W }])
    assert.deepStrictEqual(go({ [k(0, 0)]: W, [k(0, 3)]: { type: 'AN' } }, at(0, 0), at(0, 3)), ['', { [k(0, 0)]: { type: 'AN' }, [k(0, 3)]: W }], 'the rest changes place')
    assert.deepStrictEqual(go({ [k(0, 0)]: W, [k(1, 0)]: V }, at(0, 0), at(1, 0)), ['', { [k(0, 0)]: V, [k(1, 0)]: W }], 'swap')
    assert.deepStrictEqual(go({ [k(0, 0)]: { ...W, locked: true } }, at(0, 0), at(1, 2), true), ['', { [k(0, 0)]: { ...W, locked: true }, [k(1, 2)]: W }], 'copy, without the lock')
    assert(go({ [k(0, 0)]: W, [k(1, 0)]: { type: 'ΑΔΚΑΝ' } }, at(0, 0), at(1, 0))[0].includes('Κανονική'))
    // 11h: for the one who receives, and for the one who gets the other shift back
    assert(go({ [k(0, 0)]: W, [k(1, 1)]: erg('14:00', '23:00'), [k(1, 2)]: W }, at(0, 0), at(1, 3))[0] === '')
    assert(go({ [k(0, 0)]: erg('06:00', '14:00'), [k(1, 1)]: erg('14:00', '23:00') }, at(0, 0), at(1, 2))[0].includes('11'))
    assert(go({ [k(0, 0)]: W, [k(0, 1)]: erg('06:00', '14:00'), [k(1, 0)]: erg('14:00', '23:00') }, at(0, 0), at(1, 0))[0].includes('11'))
    // Both cells count as they will be: its own old place must not block it
    assert.strictEqual(go({ [k(0, 0)]: erg('14:00', '23:00') }, at(0, 0), at(0, 1))[0], '')
    assert(go({ [k(0, 0)]: erg('07:00', '15:00'), [k(0, 1)]: erg('14:00', '23:00') }, at(0, 0), at(0, 1))[0].includes('11'), 'swap of two days')
    const week = Object.fromEntries([0, 1, 2, 3, 4, 5].map((d) => [k(0, d), erg('08:00', '20:00')]))
    assert(go({ ...week, [k(1, 6)]: erg('08:00', '20:00') }, at(1, 6), at(0, 6))[0].includes('24'))
    ctx.answer = false
    assert.strictEqual(go({ [k(0, 0)]: W }, at(0, 0), at(0, 6), false, { planning: planning() })[0], null, 'closed day, user says no')
    ctx.answer = true
    assert.strictEqual(go({ [k(0, 0)]: W }, at(0, 0), at(0, 6), false, { planning: planning() })[0], '')
    assert.strictEqual(ctx.asked.length, 1)
    assert.strictEqual(go({ [k(0, 0)]: W }, at(0, 0), { vat: '999', dateStr: MON })[0], null, 'unknown employee')
    setData({ employees: emps(2).map((e, i) => (i ? { ...e, leftOn: dates[1] } : e)), shifts: { [k(0, 0)]: W } })
    assert(ctx.moveShift(at(0, 0), at(1, 2)).includes('αποχωρήσει'))
    assert.strictEqual(ctx.moveShift(at(0, 0), at(1, 1)), '')
  },
  'departure: no rest, no shifts, not shown after the last day'() {
    const e = emps(3, { restDays: [6] })
    e[1].leftOn = dates[2]
    e[1].weekWorkingHours = 31
    e[2].leftOn = '2026-06-01'
    setData({ employees: plain(e), planning: planning() })
    assert(ctx.isEmployed(e[1], dates[2]) && !ctx.isEmployed(e[1], dates[3]))
    assert.deepStrictEqual(plain(ctx.visibleEmployees(dates)).map((x) => x.vat.slice(-1)), ['0', '1'])
    ctx.ensureRestShiftsForWeek(monday())
    assert.deepStrictEqual(Object.keys(run('data').shifts), ['100000000_' + dates[6]])
    const r = ctx.generateWeek(monday())
    assert.deepStrictEqual(plain(r.rows.map((x) => x.emp.vat.slice(-1))), ['0', '1'])
    assert.deepStrictEqual(plain(r.rows[1].cells.map((s) => (ctx.isWorkingType(s) ? 'w' : s ? 'r' : '-'))).join(''), 'www----')
    assert.strictEqual(r.rows[1].hours, 18, 'the remainder belongs to whole weeks')
    assert(!r.warnings.some((w) => w.startsWith('E1')), r.warnings.join())
    assert(!Object.keys(r.shifts).some((k) => k.startsWith('100000002')))
    run('data').shifts['100000002_' + MON] = { type: 'ΑΔΚΑΝ' }
    assert.strictEqual(ctx.visibleEmployees(dates).length, 3, 'shown where something is written')
    const back = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist(run('data')))))
    assert.deepStrictEqual(back.employees.map((x) => x.leftOn), [undefined, dates[2], '2026-06-01'])
  },
  'locks: kept by the generator, by save, not by week copy'() {
    const k = (d) => '100000000_' + dates[d]
    const L = { ...erg('10:00', '18:00'), locked: true }
    const R = { type: 'AN', locked: true }
    setData({ employees: emps(1), planning: planning(), shifts: { [k(1)]: L, [k(2)]: R, [k(3)]: erg('10:00', '18:00'), [k(4)]: { type: 'AN' } } })
    const back = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist(run('data')))))
    assert.deepStrictEqual([back.shifts[k(1)], back.shifts[k(2)], back.shifts[k(4)]], [L, R, { type: 'AN' }])
    const c = ctx.generateWeek(monday(), { replaceShifts: true, replaceRest: true }).rows[0].cells
    assert.deepStrictEqual(plain([c[1], c[2]]), [L, R])
    assert(c.filter((s) => ctx.isWorkingType(s)).length === 5 && !c[3]?.locked)
    run('currentWeekStart = parseISODateLocal("2026-06-15")')
    ctx.copyPreviousWeekToCurrentWeek()
    assert.deepStrictEqual(plain(run('data').shifts['100000000_2026-06-16']), erg('10:00', '18:00'))
    assert(run('data').shifts[k(1)].locked)
  },
  'week copy: leave of the current week stays'() {
    const k = (d, w = 0) => '100000000_' + ctx.plusDaysISO(dates[d], 7 * w)
    const L = { type: 'ΑΔΚΑΝ', reason: 'x' }
    const W = erg('09:00', '17:00')
    // On a day that had work, on one that had rest, on one that was empty
    setData({ employees: emps(1, { availability: { 0: null } }), planning: planning(), shifts: { [k(0)]: W, [k(1)]: { type: 'AN' }, [k(3)]: W, [k(0, 1)]: L, [k(1, 1)]: L, [k(2, 1)]: L, [k(4, 1)]: W } })
    run('currentWeekStart = parseISODateLocal("2026-06-15")')
    ctx.asked.length = 0
    ctx.copyPreviousWeekToCurrentWeek()
    const s = plain(run('data').shifts)
    assert.deepStrictEqual([0, 1, 2, 3].map((d) => s[k(d, 1)]), [L, L, L, W])
    assert(!s[k(4, 1)], 'work is replaced as before')
    assert.strictEqual(ctx.asked.length, 1, 'no warning about a shift that is not copied')
    // Leave of the previous week is not copied, and its cell stays as it was
    setData({ employees: emps(1), shifts: { [k(0)]: L, [k(1)]: L, [k(2)]: W, [k(1, 1)]: W } })
    run('currentWeekStart = parseISODateLocal("2026-06-15")')
    ctx.copyPreviousWeekToCurrentWeek()
    assert.deepStrictEqual([0, 1, 2].map((d) => plain(run('data').shifts)[k(d, 1)]), [undefined, W, W])
  },
  'several weeks: each continues from the previous one'() {
    const zones = [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '13:00', min: 1 }, { days: [0, 1, 2, 3, 4, 5], start: '17:00', end: '21:00', min: 1 }]
    setData({ employees: emps(4), planning: planning({ demand: zones }) })
    const before = JSON.stringify(run('data').shifts)
    const done = []
    for (let i = 0; i < 4; i++) done.push(ctx.generateNextWeek(monday(), {}, done))
    assert.strictEqual(JSON.stringify(run('data').shifts), before, 'nothing written')
    assert.deepStrictEqual(plain(done.map((r) => r.dates[0])), [0, 7, 14, 21].map((n) => ctx.plusDaysISO(MON, n)))
    // The same as applying one week after the other
    for (const r of done) {
      const one = ctx.generateWeek(ctx.parseISODateLocal(r.dates[0]))
      assert.deepStrictEqual(plain(one.shifts), plain(r.shifts))
      Object.assign(run('data').shifts, r.shifts)
    }
    for (const r of done)
      r.rows.forEach((x) => r.dates.forEach((ds, i) => assert(ctx.validate11hRestBetweenDays(x.emp.vat, ds, x.cells[i] || { type: 'AN' }).ok)))
  },
  'generator: goes on from the days already scheduled'() {
    const k = (i, d) => `10000000${i}_${dates[d]}`
    const go = (shifts, x = {}, o = {}) => {
      setData({ employees: emps(2, x), shifts, planning: planning(o.planning) })
      const from = o.from || ctx.continueFrom(monday())
      return { from, r: ctx.generateWeek(monday(), { from, replaceShifts: true, replaceRest: true }) }
    }
    // Monday to Wednesday, one person 9 hours a day and the other 6
    const half = {}
    for (let d = 0; d < 3; d++) Object.assign(half, { [k(0, d)]: erg('09:00', '18:00'), [k(1, d)]: erg('15:00', '21:00') })
    let { from, r } = go(half)
    assert.strictEqual(from, dates[3])
    assert(Object.keys(r.shifts).every((x) => x.slice(-10) >= dates[3]), 'the days before are not touched, even with replace')
    // 27 done + 13 = 40. 18 done + 16: no day over 8 hours, and it says what is missing
    assert.deepStrictEqual(plain(r.rows.map((x) => x.hours)), [40, 34])
    assert(r.warnings.some((w) => w.includes('34 ώρες')), r.warnings.join())
    r.rows.forEach((x) => dates.forEach((ds, i) => assert(ctx.validate11hRestBetweenDays(x.emp.vat, ds, x.cells[i] || { type: 'AN' }).ok)))
    // Contract done: no more work. Two hours left: one short day
    for (const [end, total] of [['21:00', 40], ['19:30', 40]]) {
      const s = {}
      for (let d = 0; d < 4; d++) s[k(0, d)] = s[k(1, d)] = erg(end === '21:00' ? '11:00' : '10:00', end)
      r = go(s).r
      assert.deepStrictEqual(plain(r.rows.map((x) => x.hours)), [total, total])
    }
    // An empty cell of a day before was a day off, and stays empty
    const gap = { ...half }
    delete gap[k(1, 1)]
    ;({ from, r } = go(gap))
    assert.strictEqual(from, dates[3])
    assert(!(k(1, 1) in r.shifts) && r.rows[1].cells.filter(ctx.isWorkingType).length === 5)
    // Absence counts as a contract day
    r = go({ ...half, [k(0, 2)]: { type: 'ΑΔΚΑΝ' } }).r
    assert.strictEqual(r.rows[0].hours + r.rows[0].credited, 40)
    // Half hours and unequal contracts: the remainder is kept
    const u = {}
    for (let d = 0; d < 3; d++) u[k(0, d)] = u[k(1, d)] = erg('09:00', '15:00')
    assert.deepStrictEqual(plain(go(u, { weekWorkingHours: 31 }).r.rows.map((x) => x.hours)), [31, 31])
    for (let d = 0; d < 3; d++) u[k(0, d)] = u[k(1, d)] = erg('09:00', '15:30')
    assert.deepStrictEqual(plain(go(u, { weekWorkingHours: 31 }).r.rows.map((x) => x.hours)), [31, 31])
    // The rest of the days before is the turn of the rotation
    r = go({ ...half, [k(0, 1)]: { type: 'AN' } }, {}, { planning: { rotatingRest: [0, 1, 2, 3, 4, 5] } }).r
    assert.strictEqual(r.anchors['100000000'], dates[1])
    // Where it goes on from
    setData({ employees: emps(3), planning: planning() })
    const at = (s) => ((run('data').shifts = s), ctx.continueFrom(monday()))
    assert.strictEqual(at({}), MON)
    assert.strictEqual(at({ [k(0, 0)]: erg('09:00', '17:00') }), MON, 'one shift is not a scheduled day')
    assert.strictEqual(at({ [k(0, 4)]: erg('09:00', '17:00'), [k(1, 4)]: erg('09:00', '17:00') }), MON, 'only days from Monday on')
    const full = {}
    for (let d = 0; d < 6; d++) full[k(0, d)] = full[k(1, d)] = erg('09:00', '17:00')
    assert.strictEqual(at(full), MON, 'nothing left')
  },
  'generator: Saturdays are shared fairly'() {
    const mixed = emps(8).map((e, i) => ({ ...e, weekWorkingHours: [40, 30, 40, 20][i % 4], weekWorkingDays: [5, 5, 5, 4][i % 4] }))
    setData({ employees: mixed, planning: planning({ closedOnHolidays: false, demand: [{ days: [0, 1, 2, 3, 4], start: '09:00', end: '21:00', min: 3 }, { days: [5], start: '09:00', end: '21:00', min: 2 }] }) })
    const sat = {}
    for (let w = 0; w < 12; w++) {
      const r = ctx.generateWeek(ctx.parseISODateLocal(ctx.plusDaysISO(MON, 7 * w)))
      assert.deepStrictEqual(plain(r.warnings), [])
      r.rows.forEach((x) => (sat[x.emp.vat] = (sat[x.emp.vat] || 0) + (ctx.isWorkingType(x.cells[5]) ? 1 : 0)))
      Object.assign(run('data').shifts, r.shifts)
    }
    const n = Object.values(sat)
    assert(Math.max(...n) - Math.min(...n) <= 2, n.join())
  },
  'shortages are explained, and never called impossible when they are not'() {
    const k = (i) => '10000000' + i + '_' + dates[5]
    const e = emps(3).map((x, i) => (i === 1 ? { ...x, restDays: [5, 6] } : x))
    setData({ employees: e, shifts: { [k(0)]: { type: 'ΑΔΚΑΝ' } }, planning: planning({ demand: [{ days: [5], start: '09:00', end: '13:00', min: 2 }] }) })
    let w = ctx.generateWeek(monday()).warnings.find((x) => x.includes('Σα'))
    assert(w.includes('δεν γίνεται: μπορούν μόνο 1') && w.includes('E0: κανονική άδεια') && w.includes('E1: σταθερό ρεπό'), w)
    // Two could come but no one is scheduled: possible, so it must not say otherwise
    const ex = ctx.explainShortage(dates[0], { start: 540, end: 780, have: 0, need: 2 }, {})
    run('data').planning.demand[0].days = [0]
    assert.strictEqual(ctx.explainShortage(dates[0], { start: 540, end: 780, have: 0, need: 2 }, {}), 'δεν βρέθηκε συνδυασμός')
    run('data').planning.demand[0].min = 4
    assert(ctx.explainShortage(dates[0], { start: 540, end: 780, have: 0, need: 4 }, {}).includes('μπορούν μόνο 3'))
    assert(ex)
    setData({ employees: emps(2), planning: planning({ demand: [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '21:00', min: 2 }] }) })
    w = ctx.generateWeek(monday()).warnings
    assert(w.some((x) => x.includes('χρειάζονται 144') && x.includes('δίνουν 80')), w.join('\n'))
    assert(!w.some((x) => x.includes('δεν γίνεται')))
  },
  'drag: a bar stops at opening and closing'() {
    const ax = { start: 540, end: 1260 } // 9–21
    const w = (s, e, h, a = '10:00', b = '18:00', axis = ax) => {
      const r = ctx.stopAtWalls(s, e, h, axis, a, b)
      return [r.start, r.end, r.hit].join()
    }
    assert.strictEqual(w(11, 19), '11,19,false')
    assert.strictEqual(w(13, 21), '13,21,false')
    assert.strictEqual(w(15, 23), '13,21,true', 'keeps its length')
    assert.strictEqual(w(6, 14), '9,17,true')
    assert.strictEqual(w(8, 18, 'left'), '9,18,true')
    assert.strictEqual(w(10, 23, 'right'), '10,21,true')
    // Already outside: no further out, free to come in
    assert.strictEqual(w(6, 14, undefined, '07:00', '15:00'), '7,15,true')
    assert.strictEqual(w(10, 18, undefined, '07:00', '15:00'), '10,18,false')
    // Late closing (18–02) and an overnight shift in a 24h box
    assert.strictEqual(w(21, 29, undefined, '18:00', '02:00', { start: 1080, end: 1560 }), '18,26,true')
    assert.strictEqual(w(23, 31, undefined, '22:00', '06:00', { start: 0, end: 1440 }), '22,30,true')
    // Opening off the quarter
    assert.strictEqual(w(8.75, 16.75, undefined, '10:00', '18:00', { start: 530, end: 1260 }), [530 / 60, 530 / 60 + 8, true].join())
  },
  'page: files carry the version of their content'() {
    const html = fs.readFileSync(PAGE, 'utf8')
    assert(assets(html).length > 20)
    assert.deepStrictEqual([...new Set(assets(html).map((x) => x.v))], [assetsVersion(html)], 'run: node test-planning.js --stamp')
  },
  'employee order: move, kept by save and import'() {
    const v = () => run('data').employees.map((e) => e.vat.slice(-1)).join('')
    setData({ employees: emps(4) })
    run('viewStart = parseISODateLocal("2026-06-08")')
    ctx.moveEmployee('100000003', 0)
    assert.strictEqual(v(), '3012')
    ctx.moveEmployee('100000003', 2)
    assert.strictEqual(v(), '0132')
    ctx.moveEmployee('100000000', -1)
    ctx.moveEmployee('100000002', 9)
    ctx.moveEmployee('nobody', 0)
    assert.strictEqual(v(), '0132')
    const saved = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist(run('data')))))
    assert.strictEqual(saved.employees.map((e) => e.vat.slice(-1)).join(''), '0132')
    const m = ctx.mergeImportedState(saved, { employees: [{ vat: '000000007' }, ...emps(4)] })
    assert.strictEqual(m.employees.map((e) => e.vat.slice(-1)).join(''), '01327')
  },
  async 'storage: a failed load is never saved over the data'() {
    const stored = []
    const old = { get: ctx.localStorage.getItem, set: ctx.localStorage.setItem, norm: run('normalizeLoadedState') }
    ctx.localStorage.setItem = (k, v) => stored.push(v)
    ctx.localStorage.getItem = () => JSON.stringify({ employees: emps(2), shifts: {} })
    const alerts = []
    ctx.alert = (m) => alerts.push(m)
    let first = true
    ctx.normalizeLoadedState = (x) => {
      if (first && !(first = false)) throw new Error('broken')
      return old.norm(x)
    }
    const err = console.error
    console.error = () => {}
    try {
      await ctx.loadData()
      assert.strictEqual(alerts.length, 1)
      await ctx.saveData()
      assert.throws(() => ctx.sanitizeStateForPersist(run('data')), 'the way beforeunload stores')
      assert.deepStrictEqual(stored, [])
      ctx.normalizeLoadedState = old.norm
      run('_loadFailed = false')
      await ctx.loadData()
      await ctx.saveData()
      assert(stored.length >= 1 && run('data').employees.length === 2, 'a good load saves as always')
    } finally {
      console.error = err
      Object.assign(ctx.localStorage, { getItem: old.get, setItem: old.set })
      ctx.alert = () => {}
      ctx.normalizeLoadedState = old.norm
      run('_loadFailed = false')
    }
  },
  'json file: round trip, and bad files are refused whole'() {
    const k = (d) => '100000000_' + dates[d]
    setData({ companyName: 'Α', employees: emps(2, { leftOn: '2027-01-01', availability: { 0: null } }), planning: planning({ demand: [{ days: [5], start: '10:00', end: '14:00', min: 3 }] }), shifts: { [k(0)]: { ...erg('09:00', '13:00', { start2: '17:00', end2: '21:00', type2: 'ΤΗΛ' }), locked: true }, [k(1)]: { type: 'ΑΔΚΑΝ' }, [k(2)]: { type: 'ΜΕ' } } })
    const out = plain(ctx.sanitizeStateForPersist(run('data')))
    const back = plain(ctx.parseStateFile('\uFEFF' + JSON.stringify(out, null, 2), 'f'))
    for (const f of ['companyName', 'employees', 'shifts', 'planning']) assert.deepStrictEqual(back[f], out[f], f)
    const no = (x) => assert.throws(() => ctx.parseStateFile(typeof x === 'string' ? x : JSON.stringify(x), 'f'), /δεν άλλαξαν/)
    no('{oops')
    no('null')
    no([])
    no({})
    no({ shifts: {} })
    no({ employees: [{ vat: "1');alert(1)//" }] })
    no({ employees: [null] })
    const s = (key, v) => ({ employees: emps(1), shifts: { [key]: v } })
    no(s(k(0), erg('09:00', '"><img src=x>')))
    no(s(k(0), { type: '<b>' }))
    no(s(k(0), null))
    no(s('100000000_x', { type: 'AN' }))
    no(s("1'_" + dates[0], { type: 'AN' }))
    ctx.parseStateFile(JSON.stringify({ employees: emps(1) }), 'f')
  },
  'storage: leave and rest survive in a week without work'() {
    const e = emps(2)
    delete e[1].restDays
    const keep = (shifts) => {
      setData({ employees: e, shifts })
      return Object.keys(ctx.sanitizeStateForPersist(run('data')).shifts)
    }
    const k = (i, d) => e[i].vat + '_' + dates[d]
    assert.deepStrictEqual(plain(keep({ [k(0, 2)]: { type: 'ΑΔΚΑΝ' } })), [k(0, 2)])
    assert.deepStrictEqual(plain(keep({ [k(0, 2)]: { type: 'AN' } })), [k(0, 2)])
    assert.deepStrictEqual(plain(keep({ [k(1, 5)]: { type: 'AN' } })), [], 'fixed rest is filled in again')
  },
  async 'xlsx import keeps known employees, adds new ones'() {
    const e = emps(1, { weekWorkingHours: 20, weekWorkingDays: 4 })
    setData({ employees: plain(e), planning: planning() })
    const rows = [e[0].vat, '999999999'].map((v) => ({ ΑΦΜ: v, Επώνυμο: 'Χ', Ημερομηνία: MON, Απασχόληση: 'ΕΡΓΑΣΙΑ 09:00-17:00' }))
    ctx.XLSX = { read: () => ({ SheetNames: ['a'], Sheets: {} }), utils: { sheet_to_json: () => rows } }
    await ctx.importXlsxScheduleFile({ arrayBuffer: async () => null })
    const d = plain(run('data'))
    assert.deepStrictEqual(d.employees.find((x) => x.vat === e[0].vat), e[0])
    assert.strictEqual(d.employees.length, 2)
    assert.strictEqual(d.shifts[`${e[0].vat}_${MON}`].start, '09:00')
    assert(d.planning)
  },
  'rest days: default unchanged, rotating is not auto-filled'() {
    const e = emps(2)
    delete e[0].restDays
    setData({ employees: e })
    ctx.ensureRestShiftsForWeek(monday())
    assert.deepStrictEqual(Object.keys(run('data').shifts), [`${e[0].vat}_${dates[5]}`, `${e[0].vat}_${dates[6]}`])
  },
  'staffing: telework excluded, overnight spill, late demand, overlap = max'() {
    const e = emps(2)
    setData({
      employees: e,
      planning: planning({
        hours: hours('18:00', '02:00'),
        demand: [{ days: [0], start: '20:00', end: '02:00', min: 2 }, { days: [0], start: '00:30', end: '01:00', min: 3 }],
      }),
      shifts: {
        [`${e[0].vat}_${MON}`]: erg('18:00', '02:00'),
        [`${e[1].vat}_${MON}`]: { type: 'ΤΗΛ', start: '18:00', end: '02:00' },
      },
    })
    assert.deepStrictEqual(plain(ctx.shortagesForDate(MON)), [{ start: 1200, end: 1440, have: 1, need: 2 }])
    assert.deepStrictEqual(plain(ctx.shortagesForDate(dates[1])).map((s) => [s.start, s.end, s.have, s.need]), [
      [0, 30, 1, 2], [30, 60, 1, 3], [60, 120, 1, 2]])
  },
  'generator: 6-day business, 5-day staff, busy Saturday'() {
    setData({
      employees: emps(6),
      planning: planning({
        demand: [{ days: [0, 1, 2, 3, 4], start: '09:00', end: '21:00', min: 2 }, { days: [5], start: '09:00', end: '21:00', min: 3 }],
      }),
    })
    const before = JSON.stringify(run('data'))
    const r = ctx.generateWeek(monday())
    assert.strictEqual(JSON.stringify({ ...run('data'), weekHolidays: {} }), JSON.stringify({ ...JSON.parse(before), weekHolidays: {} }))
    r.rows.forEach((row) => {
      const work = row.cells.map((s, i) => [s, dates[i]]).filter(([s]) => ctx.isWorkingType(s))
      assert.strictEqual(work.length, 5)
      assert.strictEqual(row.hours, 40)
      assert.strictEqual(row.cells[6].type, 'AN')
      work.forEach(([s, ds]) => assert(!ctx.outsideHours(s, ds)))
    })
    run('data').shifts = r.shifts
    emps(6).forEach((e) => dates.forEach((ds) => {
      assert(ctx.validate11hRestBetweenDays(e.vat, ds, r.shifts[`${e.vat}_${ds}`]).ok)
      assert(ctx.validate24hRestInAny7Days(e.vat, ds).ok)
    }))
    assert.deepStrictEqual(plain(r.warnings), [])
    run('data').shifts = {}
    assert.deepStrictEqual(plain(ctx.generateWeek(monday()).shifts), plain(r.shifts), 'deterministic')
  },
  'generator: 11h rest in a 24h business'() {
    const demand = [{ days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00', min: 1 }]
    setData({ employees: emps(5), planning: planning({ hours: hours('00:00', '00:00', { open: '00:00', close: '00:00' }), demand }) })
    const r = ctx.generateWeek(monday())
    run('data').shifts = r.shifts
    emps(5).forEach((e) => dates.forEach((ds) => {
      assert(ctx.validate11hRestBetweenDays(e.vat, ds, r.shifts[e.vat + '_' + ds]).ok, e.vat + ' ' + ds)
      assert(ctx.validate24hRestInAny7Days(e.vat, ds).ok)
    }))
  },
  'generator: never fills a week without a 24h rest'() {
    setData({ employees: emps(1, { weekWorkingHours: 49, weekWorkingDays: 7 }), planning: planning({ hours: hours('09:00', '21:00', { open: '09:00', close: '21:00' }) }) })
    const r = ctx.generateWeek(monday())
    assert.strictEqual(r.rows[0].cells.filter((x) => ctx.isWorkingType(x)).length, 6)
    assert(r.warnings.some((w) => w.includes('δεν μπήκαν 1')))
  },
  'generator: rest day rotates between weeks'() {
    setData({ employees: emps(6), planning: planning() })
    const restOn = emps(6).map(() => new Set())
    for (let w = 0; w < 4; w++) {
      const r = ctx.generateWeek(ctx.parseISODateLocal(ctx.plusDaysISO(MON, 7 * w)))
      Object.assign(run('data').shifts, r.shifts)
      r.rows.forEach((row, i) => row.cells.slice(0, 6).forEach((s, d) => s?.type === 'AN' && restOn[i].add(d)))
    }
    restOn.forEach((s) => assert(s.size >= 2, `rest always on the same day: ${[...s]}`))
  },
  'generator: impossible staffing warns and changes nothing'() {
    setData({ employees: emps(1), planning: planning({ demand: [{ days: [0], start: '09:00', end: '21:00', min: 5 }] }) })
    const r = ctx.generateWeek(monday())
    assert(r.warnings.some((w) => w.includes('από 5')))
    assert.deepStrictEqual(plain(run('data').shifts), {})
    run('data').employees[0].availability = { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null }
    assert(ctx.generateWeek(monday()).warnings.some((w) => w.includes('δεν μπήκαν 5')))
  },
  'generator: keeps absences, shifts and fixed rest; replace options'() {
    const e = emps(1)
    const k = (d) => `${e[0].vat}_${dates[d]}`
    const shifts = { [k(0)]: { type: 'ΑΔΚΑΝ' }, [k(1)]: erg('10:00', '14:00'), [k(2)]: { type: 'AN' } }
    setData({ employees: e, planning: planning(), shifts: plain(shifts) })
    let r = ctx.generateWeek(monday())
    for (const d of [0, 1, 2]) assert(!(k(d) in r.shifts))
    assert.strictEqual(r.rows[0].cells.filter((s) => ctx.isWorkingType(s)).length, 4)
    r = ctx.generateWeek(monday(), { replaceShifts: true, replaceRest: true })
    assert(!(k(0) in r.shifts), 'absence is never replaced')
    assert.notDeepStrictEqual(plain(r.rows[0].cells[1]), shifts[k(1)])
    run('data').employees[0].restDays = [2, 6]
    r = ctx.generateWeek(monday(), { replaceShifts: true, replaceRest: true })
    assert.strictEqual(r.rows[0].cells[2].type, 'AN')
  },
  'different hours per weekday: demand is clipped, shifts fit the day'() {
    setData({
      employees: emps(6, { restDays: [6] }),
      planning: planning({ hours: { ...hours(), 5: { open: '09:00', close: '20:00' } }, demand: [{ days: [0, 5], start: '13:00', end: '21:00', min: 4 }] }),
    })
    const r = ctx.generateWeek(monday())
    assert.deepStrictEqual(plain(r.warnings), [])
    r.rows.forEach((x) => {
      assert.strictEqual(x.hours, 40)
      const s = x.cells[5]
      assert(!ctx.isWorkingType(s) || s.end <= '20:00')
    })
    // 8h do not fit in a short Saturday: said, not silent
    setData({ employees: emps(1), planning: planning({ hours: { ...hours(), 5: { open: '09:00', close: '14:00' } } }) })
    assert(ctx.generateWeek(monday()).warnings.some((w) => w.includes('δεν χωρούν')))
  },
  'daily hours: equal days, remainder last'() {
    const d = (h, n) => plain(ctx.dailyMinutes({ weekWorkingHours: h, weekWorkingDays: n })).map((m) => m / 60)
    assert.deepStrictEqual(d(40, 5), [8, 8, 8, 8, 8])
    assert.deepStrictEqual(d(30, 5), [6, 6, 6, 6, 6])
    assert.deepStrictEqual(d(31, 5), [6, 6, 6, 6, 7])
    assert.deepStrictEqual(d(39, 5), [7.5, 7.5, 8, 8, 8])
    assert.deepStrictEqual(d(40, 6), [6.5, 6.5, 6.5, 6.5, 6.5, 7.5])
    for (let h = 1; h <= 60; h += 0.25)
      for (let n = 1; n <= 7; n++) assert(Math.abs(d(h, n).reduce((a, b) => a + b) - h) < 0.01, h + '/' + n)
  },
  'generator: remainder goes to the last day worked'() {
    const lengths = (e = {}, shifts = {}, h = hours()) => {
      setData({ employees: emps(1, { weekWorkingHours: 31, restDays: [5, 6], ...e }), planning: planning({ hours: h }), shifts })
      const r = ctx.generateWeek(monday())
      return [r.rows[0].cells.filter((s) => ctx.isWorkingType(s)).map((s) => ctx.shiftTotalHours(s)), r]
    }
    assert.deepStrictEqual(plain(lengths()[0]), [6, 6, 6, 6, 7])
    assert.deepStrictEqual(plain(lengths()[1].warnings), [])
    const k = (d) => '100000000_' + dates[d]
    let [l, r] = lengths({}, { [k(4)]: { type: 'ΑΔΚΑΝ' } })
    assert.deepStrictEqual(plain(l), [6, 6, 6, 7], 'a day of leave')
    assert.deepStrictEqual(plain(r.warnings), [])
    assert.deepStrictEqual(plain(lengths({}, { [k(0)]: erg('09:00', '16:00') })[0]), [7, 6, 6, 6, 6], 'already worked by hand')
    // Friday has no room: the day before takes it
    const av = { 4: { start: '09:00', end: '15:00' } }
    assert.deepStrictEqual(plain(lengths({ availability: av })[0]), [6, 6, 6, 7, 6])
    ;[l, r] = lengths({ availability: Object.fromEntries([0, 1, 2, 3, 4].map((d) => [d, { start: '09:15', end: '15:15' }])) })
    assert.deepStrictEqual(plain(l), [6, 6, 6, 6, 6])
    assert(r.warnings.some((w) => w.includes('30 ώρες') && w.includes('31')), r.warnings.join())
    // The hour goes where people are missing
    setData({ employees: emps(1, { weekWorkingHours: 31, restDays: [5, 6] }), planning: planning({ demand: [{ days: [4], start: '14:00', end: '21:00', min: 1 }] }) })
    assert.deepStrictEqual(plain(ctx.shortagesForDate(dates[4], ctx.generateWeek(monday()).rows.reduce((o, x) => ({ ...o, [k(4)]: x.cells[4] }), {}))), [])
  },
  'generator: mornings and evenings are shared fairly over the weeks'() {
    const run4 = (n, demand, weeks = 9, extra = () => ({})) => {
      setData({ employees: emps(n).map((e, i) => ({ ...e, ...extra(i) })), planning: planning({ demand, closedOnHolidays: false }) })
      let last
      for (let w = 0; w < weeks; w++) {
        const at = ctx.plusDaysISO(MON, 7 * w)
        last = ctx.generateWeek(ctx.parseISODateLocal(at))
        last.dates.forEach((ds) => {
          const o = Object.fromEntries(last.rows.map((r, i) => [r.emp.vat + '_' + ds, r.cells[last.dates.indexOf(ds)]]))
          assert.deepStrictEqual(plain(ctx.shortagesForDate(ds, o)), [], ds)
        })
        Object.assign(run('data').shifts, last.shifts)
      }
      return last.rows.map((r) => [r.am, r.pm])
    }
    const zones = (am, pm) => [
      { days: [0, 1, 2, 3, 4], start: '09:00', end: '13:00', min: am },
      { days: [0, 1, 2, 3, 4], start: '17:00', end: '21:00', min: pm },
    ]
    const fixed = () => ({ restDays: [5, 6] })
    for (const [n, a, p] of [[2, 1, 1], [4, 1, 3], [4, 2, 2]]) {
      const r = run4(n, zones(a, p), 9, fixed)
      const pm = r.map((x) => x[1])
      assert(Math.max(...pm) - Math.min(...pm) <= 7, n + ': ' + JSON.stringify(r))
    }
    // Rotating rest days: an exchange must still leave the zones covered
    const r = run4(6, [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '13:00', min: 2 }, { days: [0, 1, 2, 3, 4, 5], start: '17:00', end: '21:00', min: 2 }]).map((x) => x[1])
    assert(Math.max(...r) - Math.min(...r) <= 10, JSON.stringify(r))
    // Morning-only people never block the rest
    const av = Object.fromEntries([0, 1, 2, 3, 4].map((d) => [d, { start: '09:00', end: '17:00' }]))
    assert.deepStrictEqual(plain(run4(2, zones(1, 1), 3, (i) => ({ restDays: [5, 6], ...(i ? {} : { availability: av }) })).map((x) => x[1])), [0, 15])
    setData({ planning: planning({ hours: { ...hours(), 5: { open: '09:00', close: '20:00' } } }) })
    assert.deepStrictEqual([erg('09:00', '17:00'), erg('11:00', '19:00'), erg('13:00', '21:00'), { type: 'AN' }].map((s) => ctx.shiftLateness(s, MON)), [-1, 0, 1, 0])
    assert.strictEqual(ctx.shiftLateness(erg('12:00', '20:00'), dates[5]), 1)
  },
  'generator: holiday counts as a day'() {
    // Week of Wed 28 Oct 2026 (closed)
    setData({ employees: emps(1), planning: planning() })
    const r = ctx.generateWeek(ctx.parseISODateLocal('2026-10-26'))
    assert.strictEqual(r.rows[0].hours, 32)
    assert.strictEqual(r.rows[0].credited, 8)
    assert.deepStrictEqual(plain(r.warnings), [])
  },
  'generator: part-time exact hours'() {
    setData({ employees: emps(1, { weekWorkingHours: 30, weekWorkingDays: 4 }), planning: planning() })
    const r = ctx.generateWeek(monday())
    assert.strictEqual(r.rows[0].hours, 30)
    assert.deepStrictEqual(plain(r.rows[0].cells.filter((s) => !ctx.isWorkingType(s)).map((s) => s.type).sort()), ['AN', 'AN', 'ΜΕ'].sort())
  },
  'totals: 6x8 rotating = 40 within + 8 extra, fixed rest as before'() {
    const week = (e) => {
      setData({ employees: e, shifts: Object.fromEntries(dates.slice(0, 6).map((ds) => [`${e[0].vat}_${ds}`, erg('09:00', '17:00')])) })
      const b = weekBuckets(e[0].vat)
      return [b.within_work_day, b.ye_work_day]
    }
    const fixed = emps(1)
    delete fixed[0].restDays
    assert.deepStrictEqual(week(emps(1)), [40, 8])
    assert.deepStrictEqual(week(fixed), [40, 8])
  },
  'grid: box axis is opening to closing, columns proportional'() {
    setData({ planning: planning() })
    const ax = ctx.dayAxis(MON)
    const g = (s, e, a = ax) => plain(ctx.segGeom(s * 60, e * 60, a))
    assert.deepStrictEqual(g(9, 21), { left: 0, width: 100, outL: false, outR: false })
    assert.deepStrictEqual(g(12, 15), { left: 25, width: 25, outL: false, outR: false })
    assert.deepStrictEqual(g(7, 15), { left: 0, width: 50, outL: true, outR: false })
    for (const [s, e] of [[5, 8], [22, 24]]) {
      const x = g(s, e)
      assert(x.width > 0 && x.left >= 0 && x.left + x.width <= 100, 'fully outside stays visible')
    }
    const w = plain(ctx.dayColumnWidths([ax, { start: 540, end: 900 }, ctx.dayAxis('2026-06-14')], 90))
    assert(Math.abs(w[0] - 2 * w[1]) < 1e-9 && w[2] < w[1])
    assert(Math.abs(w.reduce((a, b) => a + b) - 90) < 1e-9)
    assert.strictEqual(ctx.shortRange('09:00', '17:30'), '9–17:30')
    assert.strictEqual(ctx.shortRange('00:00', '08:00'), '0–8')
    setData({})
    assert.deepStrictEqual(plain(ctx.dayAxis(MON)), { start: 0, end: 1440 })
  },
  'grid: after-midnight part is drawn exactly once'() {
    const spill = (h, end) => {
      setData({ planning: planning({ hours: h }) })
      return ctx._visibleSpillover([{ endMinutes: end }], dates[1]).length
    }
    assert.strictEqual(spill(hours('18:00', '02:00'), 120), 0)
    assert.strictEqual(spill(hours('00:00', '00:00'), 360), 1)
    setData({})
    assert.strictEqual(ctx._visibleSpillover([{ endMinutes: 360 }], dates[1]).length, 1)
  },
  'grid: consecutive days of one absence form one run'() {
    const A = { type: 'ΑΔΚΑΝ' }
    const r = plain(ctx.absenceRuns([A, A, { type: 'ΑΔΑΣ' }, { type: 'AN' }, { type: 'AN' }, erg('09:00', '17:00'), A], [10, 20, 10, 10, 10, 10, 10]))
    assert.deepStrictEqual(r.map((x) => [x.prev, x.next]), [[false, true], [true, false], ...Array(5).fill([false, false])])
    assert.strictEqual(r[0].labelWidth, 300)
  },
  'day popup: cells cover exactly opening to closing'() {
    const c = (a, b) => plain(ctx.timelineCells({ start: a, end: b })).map((x) => [x.start, x.end])
    assert.deepStrictEqual(c(510, 690), [[510, 540], [540, 600], [600, 660], [660, 690]])
    assert.strictEqual(c(540, 1260).length, 12)
    assert.deepStrictEqual(c(1380, 1560).map((x) => x[0]), [1380, 1440, 1500])
    setData({ planning: planning() })
    assert.deepStrictEqual(plain(ctx.timelineAxis('2026-06-14')), { axis: { start: 0, end: 1440 }, closed: true })
    setData({ employees: emps(1), shifts: Object.fromEntries(dates.slice(1, 4).map((ds) => ['100000000_' + ds, { type: 'ΑΔΑΣ' }])) })
    assert.deepStrictEqual(plain(ctx.timelineAbsenceRun('100000000', dates[2], 'ΑΔΑΣ')), { from: dates[1], to: dates[3] })
  },
  'rest gap: overnight end and second part of a split shift count'() {
    const gap = (prev) => {
      setData({ employees: emps(1), shifts: { ['100000000_' + MON]: prev, ['100000000_' + dates[2]]: erg('09:00', '17:00') } })
      return [
        ctx.getGapToPrevShift('100000000', dates[1], '07:00'),
        ctx.getInterShiftGapHours('100000000', dates[1]),
      ]
    }
    assert.deepStrictEqual(gap(erg('18:00', '02:00')), [5, 31])
    assert.deepStrictEqual(gap(erg('09:00', '13:00', { start2: '18:00', end2: '22:00' })), [9, 35])
    assert.deepStrictEqual(gap(erg('09:00', '17:00')), [14, 40])
  },
  'settings: summaries and weekly demand map'() {
    assert.strictEqual(ctx.planDayList([5, 0, 1, 2, 3]), 'Δε–Πε, Σα')
    assert.strictEqual(ctx.planDayList([0, 1]), 'Δε, Τρ')
    assert.strictEqual(ctx.planHoursSummary({ ...hours(), 5: { open: '09:00', close: '18:00' } }), 'Δε–Πα 9–21 · Σα 9–18 · Κυ κλειστά')
    assert.strictEqual(ctx.planDuration([erg('09:00', '13:00'), erg('17:30', '21:00')]), '7.5ω')
    const demand = [{ days: [0], start: '09:00', end: '11:00', min: 2 }, { days: [0], start: '10:30', end: '12:00', min: 4 }, { days: [0], start: '09:00', end: '12:00', min: 9, from: MON }]
    const g = plain(ctx.planWeekDemand({ hours: hours(), demand }, { start: 480, end: 780 }))
    assert.deepStrictEqual(g[0], [null, 2, 4, 4, 0])
    assert.deepStrictEqual(g[6], [null, null, null, null, null])
    const late = plain(ctx.planWeekDemand({ hours: hours('18:00', '02:00'), demand: [{ days: [0], start: '00:00', end: '02:00', min: 3 }] }, { start: 1320, end: 1560 }))
    assert.deepStrictEqual(late[0], [0, 0, 3, 3])
  },
  'special Sunday: opens, independent of the week, over 5h owes a rest day'() {
    const SUN = dates[6]
    const sp = { specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min: 2 }] }
    const e = emps(1)
    const v = e[0].vat
    const next = ctx.plusDaysISO(SUN, 1)
    const week = (from, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [v + '_' + ctx.plusDaysISO(from, i), erg('09:00', '17:00')]))
    assert.deepStrictEqual(planning({ specialSundays: [{ date: MON, open: '11:00', close: '20:00' }, sp.specialSundays[0], sp.specialSundays[0]] }).specialSundays, sp.specialSundays)
    // opening hours, even on a public holiday (15 Aug 2027 is a Sunday)
    setData({ planning: planning(sp), employees: e })
    assert.deepStrictEqual(plain(ctx.getOpenInterval(SUN)), { start: 660, end: 1200 })
    assert.strictEqual(ctx.getOpenInterval(ctx.plusDaysISO(SUN, 7)), null)
    setData({ planning: planning({ specialSundays: [{ date: '2027-08-15', open: '11:00', close: '16:00' }] }) })
    assert(ctx.getOpenInterval('2027-08-15'))
    // 6 days + Sunday: allowed only on special Sundays
    setData({ planning: planning(sp), employees: e, shifts: week(MON, 6) })
    assert(ctx.validate24hRestInAny7Days(v, SUN, erg('11:00', '16:00')).ok)
    const other = ctx.plusDaysISO(SUN, 7)
    setData({ planning: planning(sp), employees: e, shifts: week(next, 6) })
    assert(!ctx.validate24hRestInAny7Days(v, other, erg('09:00', '17:00')).ok)
    // the 5h limit is inclusive
    const debt = (sunday, n, x = {}) => {
      setData({ planning: planning(sp), employees: plain(e).map((y) => ({ ...y, ...x })), shifts: { [v + '_' + SUN]: sunday, ...week(next, n) } })
      const d = ctx.sundayRestDebt(v, next)
      return d && [d.allowed, d.used, d.scheduled, d.ok]
    }
    assert.strictEqual(debt(erg('11:00', '16:00'), 5), null)
    assert.deepStrictEqual(debt(erg('11:00', '16:15'), 5), [4, 5, true, false])
    assert.deepStrictEqual(debt(erg('11:00', '20:00'), 4), [4, 4, true, true])
    assert.deepStrictEqual(debt(erg('11:00', '20:00'), 0), [4, 0, false, true])
    assert.deepStrictEqual(debt(erg('11:00', '20:00'), 5, { weekWorkingDays: 6 }), [5, 5, true, true])
    assert(debt(erg('11:00', '14:00', { start2: '17:00', end2: '20:00' }), 5), 'split parts add up')
    // absence is not rest
    debt(erg('11:00', '20:00'), 4)
    run('data').shifts[v + '_' + ctx.plusDaysISO(next, 4)] = { type: 'ΑΔΚΑΝ' }
    assert.strictEqual(ctx.sundayRestDebt(v, next).ok, false)
    // not a special Sunday: nothing changes
    setData({ planning: planning(), employees: e, shifts: { [v + '_' + SUN]: erg('11:00', '20:00'), ...week(next, 5) } })
    assert.strictEqual(ctx.sundayRestDebt(v, next), null)
  },
  'special Sunday: warnings when saving'() {
    const SUN = dates[6]
    const next = ctx.plusDaysISO(SUN, 1)
    const e = emps(1)
    const v = e[0].vat
    const pl = planning({ specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min: 1 }] })
    const ask = (items, shifts = {}) => {
      setData({ planning: plain(pl), employees: plain(e), shifts })
      ctx.asked = []
      ctx.confirmPlanning(items.map(([dateStr, shift]) => ({ vat: v, dateStr, shift })))
      return ctx.asked
    }
    assert.strictEqual(ask([[SUN, erg('11:00', '16:00')]]).length, 0)
    assert(ask([[SUN, erg('11:00', '17:00')]])[0].includes('επιπλέον ρεπό'))
    const five = [0, 1, 2, 3, 4].map((i) => [ctx.plusDaysISO(next, i), erg('09:00', '17:00')])
    const sunday = { [v + '_' + SUN]: erg('11:00', '20:00') }
    assert.strictEqual(ask(five.slice(0, 4), { ...sunday }).length, 0)
    const asked = ask(five, { ...sunday })
    assert.strictEqual(asked.length, 1)
    assert.strictEqual(asked[0].split('επιπλέον ρεπό').length, 2, 'once per employee and week')
  },
  'special Sunday: no automatic rest on it'() {
    const e = emps(1)
    delete e[0].restDays
    setData({ employees: e, planning: planning({ specialSundays: [{ date: dates[6], open: '11:00', close: '20:00' }] }) })
    ctx.ensureRestShiftsForWeek(monday())
    assert.deepStrictEqual(Object.keys(run('data').shifts), [e[0].vat + '_' + dates[5]])
  },
  'special Sunday: generator'() {
    const SUN = dates[6]
    const next = ctx.plusDaysISO(SUN, 1)
    const pl = planning({ specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min: 2, staff: 'min' }] })
    const e = emps(6)
    e[0].noOpenSundays = true
    setData({ employees: plain(e), planning: plain(pl) })
    const r = ctx.generateWeek(monday())
    assert.deepStrictEqual(plain(r.warnings), [])
    r.rows.forEach((row, i) => {
      assert.strictEqual(row.cells.slice(0, 6).filter((x) => ctx.isWorkingType(x)).length, 5, 'five days besides the Sunday')
      assert.strictEqual(row.hours, 40)
      assert(row.sunday <= 5)
      if (i === 0) assert.strictEqual(row.sunday, 0)
      assert(ctx.validate11hRestBetweenDays(row.emp.vat, SUN, row.cells[6]).ok)
    })
    assert.strictEqual(r.rows.filter((x) => x.sunday === 5).length, 4)
    // next week after one long and one short Sunday
    setData({ employees: plain(e), planning: plain(pl), shifts: { [e[1].vat + '_' + SUN]: erg('11:00', '20:00'), [e[2].vat + '_' + SUN]: erg('11:00', '16:00') } })
    const n = ctx.generateWeek(ctx.parseISODateLocal(next))
    const worked = n.rows.map((row) => row.cells.filter((x) => ctx.isWorkingType(x)).length)
    assert.deepStrictEqual(plain(worked), [5, 4, 5, 5, 5, 5])
    assert.deepStrictEqual(plain(n.warnings), [])
    assert.strictEqual(n.rows[1].cells.filter((x) => x.type === 'AN').length, 3)
    // fewest Sundays first
    const SUN2 = ctx.plusDaysISO(SUN, 14)
    pl.specialSundays.push({ date: SUN2, open: '11:00', close: '16:00', min: 2, staff: 'min' })
    setData({ employees: emps(4), planning: pl, shifts: { '100000000_2026-06-14': erg('11:00', '16:00'), '100000001_2026-06-14': erg('11:00', '16:00') } })
    const f = ctx.generateWeek(ctx.parseISODateLocal(SUN2)).rows.map((x) => x.sunday)
    assert.deepStrictEqual(plain(f), [0, 0, 5, 5])
  },
  'generator: open Sunday is always staffed'() {
    const SUN = dates[6]
    const go = (min, pre, x = {}, o = {}) => {
      const e = emps(4, x)
      if (o.defaultRest) e.forEach((y) => delete y.restDays)
      const shifts = Object.fromEntries(e.map((y) => [y.vat + '_' + SUN, pre]).filter(([, v]) => v))
      setData({ employees: e, planning: planning({ specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min, staff: 'min' }] }), shifts })
      const r = ctx.generateWeek(monday())
      return { n: r.rows.filter((y) => y.sunday > 0 && y.sunday <= 5).length, r }
    }
    assert.strictEqual(go(0).n, 2, 'no people set: covered by one at a time')
    assert.strictEqual(go(1, { type: 'AN' }).n, 2, 'rest already written')
    const d = go(1, { type: 'AN' }, {}, { defaultRest: true })
    assert.strictEqual(d.n, 2, 'default Sat/Sun rest')
    d.r.rows.filter((y) => !y.sunday).forEach((y) => assert(!((y.emp.vat + '_' + SUN) in d.r.shifts), 'the others keep their rest'))
    const leave = go(1, { type: 'ΑΔΚΑΝ' })
    assert.strictEqual(leave.n, 0)
    assert(!Object.keys(leave.r.shifts).some((k) => k.endsWith(SUN)), 'leave is kept')
    assert(leave.r.warnings.some((w) => w.includes('κανείς')))
    // Sunday open every week
    const every = (x) => {
      const e = emps(4)
      if (x) e.forEach((y) => delete y.restDays)
      setData({ employees: e, planning: planning({ hours: hours('09:00', '21:00', { open: '11:00', close: '19:00' }) }) })
      return ctx.generateWeek(monday())
    }
    assert(every().rows.some((y) => ctx.isWorkingType(y.cells[6])))
    assert(every(true).warnings.some((w) => w.includes('Κυ') && w.includes('κανείς')), 'fixed rest explains the gap')
  },
  'generator: everyone available works the open Sunday, spread over the hours'() {
    const SUN = dates[6]
    for (const min of [0, 1, 2, 4]) for (const defaultRest of [false, true]) for (const n of [1, 2, 4, 7]) {
      const e = emps(n)
      if (defaultRest) e.forEach((y) => delete y.restDays)
      setData({ employees: e, planning: planning({ specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min }] }) })
      const r = ctx.generateWeek(monday())
      const sun = r.rows.map((y) => y.cells[6])
      const what = JSON.stringify({ min, defaultRest, n, sun })
      assert(sun.every((x) => ctx.isWorkingType(x)), 'all work ' + what)
      assert(r.rows.every((y) => y.sunday === 5), what)
      if (n > 1) {
        const cov = ctx.coverageForDate(SUN, r.shifts).slice(44, 80)
        assert(Math.min(...cov) >= Math.floor(n / 2), 'no hour is left thin ' + what)
      }
    }
    // not available, and blocked only by the 11h rest
    const e = emps(4)
    e[0].noOpenSundays = true
    const next = ctx.plusDaysISO(SUN, 1)
    setData({
      employees: e,
      planning: planning({ specialSundays: [{ date: SUN, open: '11:00', close: '20:00', min: 1 }] }),
      shifts: { [e[1].vat + '_' + next]: erg('01:00', '09:00') },
    })
    const r = ctx.generateWeek(monday())
    assert.deepStrictEqual(plain(r.rows.map((y) => y.sunday)), [0, 0, 5, 5])
    assert.deepStrictEqual(plain(r.warnings.filter((w) => w.includes('δεν μπήκε Κυριακή')).map((w) => /φόρμα|11ωρη/.exec(w)[0])), ['φόρμα', '11ωρη'])
  },
  'open Sunday: weekly "no Sundays" and fixed rest do not exclude anyone'() {
    // Same setup as a reported case: 2 default, 2 with Sunday rest + unavailable on Sundays
    const SUN = dates[6]
    const e = emps(4)
    delete e[0].restDays
    delete e[1].restDays
    for (const x of [e[2], e[3]]) Object.assign(x, { restDays: [6], availability: { 6: null } })
    Object.assign(e[3], { weekWorkingHours: 30 })
    const pl = planning({
      specialSundays: [{ date: SUN, open: '10:00', close: '17:00', min: 3 }],
      demand: [{ days: [6], start: '09:00', end: '16:00', min: 3 }],
    })
    const shifts = Object.fromEntries(e.map((x) => [x.vat + '_' + SUN, { type: 'AN' }]))
    setData({ employees: plain(e), planning: plain(pl), shifts })
    const r = ctx.generateWeek(monday())
    assert.deepStrictEqual(plain(r.rows.map((x) => x.sunday)), [5, 5, 5, 5])
    assert.strictEqual(ctx.shiftPlanningProblems(e[2].vat, SUN, erg('10:00', '15:00')).length, 0)
    assert(ctx.outsideAvailability(e[2], erg('10:00', '15:00'), ctx.plusDaysISO(SUN, 7)), 'other Sundays unchanged')
    // hours given for Sunday still apply, and the reason is shown
    run('data').employees[2].availability = { 6: { start: '14:00', end: '17:00' } }
    const h = ctx.generateWeek(monday())
    assert.strictEqual(h.rows[2].sunday, 0)
    assert(h.warnings.some((w) => w.startsWith('E2') && w.includes('ώρες διαθεσιμότητας')))
    const kept = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist({ ...run('data'), employees: [{ ...e[0], noOpenSundays: true }] }))))
    assert.strictEqual(kept.employees[0].noOpenSundays, true)
  },
  'holidays are not rest days: rules'() {
    const XM = '2026-12-21' // Fri 25 and Sat 26 are holidays
    const xd = Array.from({ length: 7 }, (_, i) => ctx.plusDaysISO(XM, i))
    const st = (cells, x = {}, pl = {}) => {
      const e = emps(1, x)
      if (x.restDays === null) delete e[0].restDays
      setData({ employees: e, planning: planning(pl), shifts: Object.fromEntries(cells.map((c, i) => [e[0].vat + '_' + xd[i], c]).filter(([, c]) => c)) })
      const h = ctx.holidayRestStatus(e[0].vat, XM)
      return h && plain([h.holidays.map((d) => Number(d.slice(8))), h.missing])
    }
    const W = erg('09:00', '17:00')
    const A = { type: 'AN' }
    const L = { type: 'ΑΔΚΑΝ' }
    const N = null
    assert.deepStrictEqual(st([W, W, W, W, N, N, A]), [[25, 26], 1], 'holidays left empty are not rest')
    assert.deepStrictEqual(st([W, W, W, W, A, A, A]), [[25, 26], 1], 'nor when rest is written on them')
    assert.deepStrictEqual(st([W, W, W, A, N, N, A]), [[25, 26], 0], 'moved to another day')
    assert.deepStrictEqual(st([W, W, W, L, N, N, A]), [[25, 26], 1], 'leave is not rest')
    // a fixed rest day that meets a holiday is not moved
    assert.deepStrictEqual(st([W, W, W, W, N, A, A], { restDays: [5, 6] }), [[25], 0])
    assert.deepStrictEqual(st([W, W, W, W, N, A, A], { restDays: null }), [[25], 0], 'default Sat/Sun')
    assert.deepStrictEqual(st([W, W, W, W, A, N, A], { restDays: [4, 6] }), [[26], 0])
    // six-day contract has only the Sunday
    assert.deepStrictEqual(st([W, W, W, W, N, N, A], { weekWorkingDays: 6 }), [[25, 26], 0])
    // part-time: the holiday may meet a non-work day
    assert.deepStrictEqual(st([W, W, { type: 'ΜΕ' }, A, N, N, A], { weekWorkingDays: 3 }), [[25, 26], 0])
    // a weekday on which the shop is always closed is nobody's moved rest
    assert.deepStrictEqual(st([W, W, W, W, N, N, N], {}, { hours: { ...hours(), 5: null } }), [[25], 0])
    // not scheduled yet
    assert.deepStrictEqual(st([N, N, N, N, N, N, N]), [[25, 26], 0])
    // saving asks once
    st([W, W, W, N, N, N, A])
    ctx.asked = []
    ctx.confirmPlanning([{ vat: '100000000', dateStr: xd[3], shift: W }])
    assert.strictEqual(ctx.asked.length, 1)
    assert(ctx.asked[0].includes('λείπει 1 ρεπό'))
    // Sunday always counts as rest; ordinary weeks have no such rule
    setData({ employees: emps(1), planning: planning({ hours: hours('09:00', '21:00', { open: '09:00', close: '15:00' }) }) })
    assert(!ctx.holidayNotRest('100000000', '2027-08-15'))
    assert.strictEqual(ctx.holidayRestStatus('100000000', MON), null)
    // a holiday declared by the user counts too
    setData({ employees: emps(1), planning: planning(), weekHolidays: { [MON]: [2] } })
    assert(ctx.holidayNotRest('100000000', dates[2]))
  },
  'holidays are not rest days: generator'() {
    const XM = '2026-12-21'
    const xd = Array.from({ length: 7 }, (_, i) => ctx.plusDaysISO(XM, i))
    const gen = (o = {}) => {
      const e = emps(4)
      e[1].restDays = [6]
      delete e[2].restDays
      e[3].restDays = [4, 6]
      const pre = o.rest ? e.flatMap((x) => xd.slice(4).map((d) => [x.vat + '_' + d, { type: 'AN' }])) : []
      setData({ employees: e, planning: planning({ closedOnHolidays: !o.open }), shifts: Object.fromEntries(pre) })
      const r = ctx.generateWeek(ctx.parseISODateLocal(XM))
      const after = Object.assign({}, run('data').shifts, r.shifts)
      r.rows.forEach((y) => assert.strictEqual(ctx.holidayRestStatus(y.emp.vat, XM, after).missing, 0))
      return r
    }
    for (const rest of [false, true]) {
      const r = gen({ rest })
      const worked = r.rows.map((y) => y.cells.filter((c) => ctx.isWorkingType(c)).length)
      assert.deepStrictEqual(plain(worked), [3, 3, 4, 4], 'rotating 3, fixed Sat or Fri 4')
      assert.deepStrictEqual(plain(r.warnings), [])
      for (const i of [0, 1]) {
        assert.strictEqual(r.rows[i].cells.slice(0, 4).filter((c) => c.type === 'AN').length, 1, 'rest on a normal day')
        assert(!r.rows[i].cells[4] && !r.rows[i].cells[5], 'holiday is not marked as rest')
      }
      assert.strictEqual(r.rows[2].cells[5].type, 'AN')
      assert.strictEqual(r.rows[3].cells[4].type, 'AN')
    }
    // open on holidays: nobody has the holiday off as rest
    const o = gen({ open: true, rest: true })
    for (const i of [0, 1]) assert(ctx.isWorkingType(o.rows[i].cells[4]) && ctx.isWorkingType(o.rows[i].cells[5]))
    o.rows.forEach((y) => assert(y.cells.filter((c) => ctx.isWorkingType(c)).length <= 5))
    // ...even when all the demand is on the other days
    setData({ employees: emps(4), planning: planning({ closedOnHolidays: false, demand: [{ days: [0, 1, 2, 3], start: '09:00', end: '21:00', min: 4 }] }) })
    ctx.generateWeek(ctx.parseISODateLocal(XM)).rows.forEach((y) => {
      assert(ctx.isWorkingType(y.cells[4]) && ctx.isWorkingType(y.cells[5]), 'holiday is worked, rest is elsewhere')
      assert.strictEqual(y.cells.slice(0, 4).filter((c) => c.type === 'AN').length, 1)
    })
    // both rules together: a long open Sunday owes one more rest in the Christmas week
    const e = emps(1)
    setData({
      employees: e,
      planning: planning({ specialSundays: [{ date: '2026-12-20', open: '11:00', close: '20:00', min: 1 }] }),
      shifts: { [e[0].vat + '_2026-12-20']: erg('11:00', '20:00') },
    })
    const c = ctx.generateWeek(ctx.parseISODateLocal(XM)).rows[0].cells
    assert.strictEqual(c.filter((x) => ctx.isWorkingType(x)).length, 2)
  },
  'cover group: opposite shifts'() {
    const go = (list, pl = {}, shifts = {}) => {
      setData({ employees: list, planning: planning(pl), shifts })
      const done = []
      for (let w = 0; w < 3; w++) done.push(ctx.generateNextWeek(monday(), {}, done))
      return done
    }
    const G = (n, k = 2, x = {}) => emps(n, x).map((e, i) => (i < k ? { ...e, coverGroup: 'Υ' } : e))
    // Two with eight hours in twelve: always opposite, rests on different days
    const opposite = (r) => {
      for (let d = 0; d < 6; d++) {
        const on = [0, 1].map((i) => r.rows[i].cells[d]).filter((s) => ctx.isWorkingType(s))
        assert(on.length, 'never both off')
        if (on.length === 2) assert.deepStrictEqual(plain(on.map((s) => s.start)).sort(), ['09:00', '13:00'])
      }
    }
    for (const n of [2, 5]) go(G(n)).forEach(opposite)
    // ...also against the zones and with everyone's turn to rest on the same day
    go(G(4), { demand: [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '13:00', min: 4 }] }).forEach(opposite)
    go(G(3, 2, { rotateFrom: MON }), { rotatingRest: [0, 1, 2, 3, 4] }).forEach(opposite)
    // Mornings and evenings change hands
    const all = go(G(2)).slice(0, 2) // whole weeks alternate, so an even number of them
    const pm = [0, 1].map((i) => all.reduce((n, r) => n + r.rows[i].cells.filter((s) => s?.start === '13:00').length, 0))
    assert(Math.abs(pm[0] - pm[1]) <= 2, pm.join())
    assert(all[0].warnings.some((w) => w.startsWith('Ομάδα Υ')), 'the hours of their rests are reported')
    // Three cover everything, and the fourth does not count
    go(G(4, 3)).forEach((r) => assert(!r.warnings.some((w) => w.startsWith('Ομάδα')), r.warnings.join()))
    // An existing shift of the one decides the other's
    const r = go(G(2), {}, Object.fromEntries([0, 1, 2].map((d) => ['100000000_' + dates[d], erg('13:00', '21:00', { locked: true })])))[0]
    assert.deepStrictEqual([...new Set(r.rows[1].cells.slice(0, 3).filter((s) => ctx.isWorkingType(s)).map((s) => s.start))], ['09:00'])
    // Alone in the group, or the other one left: no rule
    assert(!go(G(2, 1))[0].warnings.some((w) => w.startsWith('Ομάδα')))
    const left = G(2)
    left[1].leftOn = '2026-06-01'
    assert(!go(left)[0].warnings.some((w) => w.startsWith('Ομάδα')))
    // Gaps: split, telework, over midnight, closed
    const two = G(2)
    const gaps = (s, pl = {}, day = MON) => {
      setData({ employees: two, planning: planning(pl), shifts: Object.fromEntries(Object.entries(s).map(([k, v]) => ['10000000' + k, v])) })
      return ctx.groupGapsText(ctx.groupGaps(two, day))
    }
    assert.strictEqual(gaps({ ['0_' + MON]: erg('09:00', '13:00', { start2: '17:00', end2: '21:00' }) }), '13:00–17:00')
    assert.strictEqual(gaps({ ['0_' + MON]: erg('09:00', '17:00'), ['1_' + MON]: { type: 'ΤΗΛ', start: '13:00', end: '21:00' } }), '17:00–21:00')
    assert.strictEqual(gaps({ ['0_' + MON]: erg('18:00', '02:00') }, { hours: hours('18:00', '03:00') }), '02:00–03:00')
    assert.strictEqual(gaps({ ['0_' + MON]: erg('22:00', '06:00') }, { hours: hours('00:00', '00:00') }, dates[1]), '06:00–00:00')
    assert.strictEqual(gaps({}, {}, dates[6]), '')
    const back = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist({ ...run('data'), employees: emps(2, { coverGroup: ' Υ ' }) }))))
    assert.strictEqual(back.employees[1].coverGroup, 'Υ')
    assert.strictEqual(ctx.mergeImportedState(back, { employees: [{ vat: '100000001', nickName: 'ν' }] }).employees[1].coverGroup, 'Υ')
  },
  'staffing grid: edited cells become zones'() {
    const none = () => null
    const open = (o) => () => o
    const cell = (day, a, b) => ({ day, start: a * 60, end: b * 60 })
    const set = (demand, cells, n, o = none, from, to) => plain(ctx.editDemand(demand, cells, typeof n === 'function' ? n : () => n, o, from, to))
    const z = (days, start, end, min, x = {}) => ({ days, start, end, min, ...x })
    // Adding, same zone on many days, erasing
    let d = set([], [0, 1, 2].flatMap((day) => [cell(day, 9, 10), cell(day, 10, 11)]), 2)
    assert.deepStrictEqual(d, [z([0, 1, 2], '09:00', '11:00', 2)])
    d = set(d, [cell(1, 10, 11)], 5)
    assert.deepStrictEqual(d, [z([0, 2], '09:00', '11:00', 2), z([1], '09:00', '10:00', 2), z([1], '10:00', '11:00', 5)])
    d = set(d, [cell(1, 10, 11)], 2)
    assert.deepStrictEqual(d, [z([0, 1, 2], '09:00', '11:00', 2)], 'joined again')
    assert.deepStrictEqual(set(d, [0, 1, 2].map((x) => cell(x, 9, 11)), 0), [])
    // Relative, each cell from its own number, never below zero
    const two = [z([0], '09:00', '10:00', 1), z([0], '10:00', '11:00', 4)]
    assert.deepStrictEqual(set(two, [cell(0, 9, 10), cell(0, 10, 11)], (n) => n + 1), [z([0], '09:00', '10:00', 2), z([0], '10:00', '11:00', 5)])
    assert.deepStrictEqual(set(two, [cell(0, 9, 10)], (n) => n - 3), [z([0], '10:00', '11:00', 4)])
    // Overlapping zones, half hours, and what lies outside the cells is kept
    const over = [z([0], '08:30', '12:00', 1), z([0], '10:00', '11:00', 3)]
    assert.deepStrictEqual(set(over, [cell(0, 11, 12)], 2), [z([0], '08:30', '10:00', 1), z([0], '10:00', '11:00', 3), z([0], '11:00', '12:00', 2)])
    // Other periods and other days stay as they are
    const season = z([0], '09:00', '12:00', 9, { from: MON, to: dates[6] })
    assert.deepStrictEqual(set([season, z([3], '09:00', '12:00', 1)], [cell(0, 9, 10)], 1), [season, z([3], '09:00', '12:00', 1), z([0], '09:00', '10:00', 1)])
    assert.deepStrictEqual(set([season], [cell(0, 11, 12)], 0, none, MON, dates[6]), [{ ...season, end: '11:00' }])
    // After midnight: both ways of writing it, 24 hours
    const late = open({ start: 1080, end: 1560 })
    for (const zone of [z([0], '18:00', '02:00', 2), z([0], '00:00', '02:00', 2)]) {
      d = set([zone], [cell(0, 25, 26)], 0, late)
      setData({ planning: planning({ hours: hours('18:00', '02:00'), demand: d }) })
      const req = ctx.requiredForDate(dates[1])
      assert.deepStrictEqual([req[0], req[3], req[4], req[7]], [2, 2, 0, 0])
    }
    d = set([], [cell(0, 24, 26)], 3, late)
    setData({ planning: planning({ hours: hours('18:00', '02:00'), demand: d }) })
    assert.deepStrictEqual([ctx.requiredForDate(dates[1])[7], ctx.requiredForDate(dates[1])[8]], [3, 0])
    assert.deepStrictEqual(set([], [cell(0, 0, 24)], 1), [z([0], '00:00', '00:00', 1)])
    // An edit never changes what is required anywhere else (random zones)
    const rnd = ctx._seededRandom(7)
    const int = (n) => Math.floor(rnd() * n)
    for (let t = 0; t < 300; t++) {
      const [o, c] = [['09:00', '21:00'], ['18:00', '02:00'], ['00:00', '00:00'], ['08:30', '17:15']][t % 4]
      const iv = ctx._rangeMinutes(o, c)
      const zones = Array.from({ length: 1 + int(4) }, () => z([0, 1, 2, 3, 4, 5, 6].filter(() => rnd() < 0.6).concat(int(7)).filter((x, i, a) => a.indexOf(x) === i), ctx._hhmm(int(96) * 15), ctx._hhmm(int(96) * 15), 1 + int(5)))
      const all = hours(o, c, { open: o, close: c })
      const map = (demand) => plain(ctx.planWeekDemand({ hours: all, demand, periods: [] }, { start: 0, end: 2880 }, 15))
      const day = int(7)
      const start = iv.start + int((iv.end - iv.start) / 15) * 15
      const before = map(zones)
      before[day][start / 15] = 4
      assert.deepStrictEqual(map(set(zones, [{ day, start, end: start + 15 }], 4, open(iv))), before, JSON.stringify([o, zones, day, start]))
    }
    // The grid of a period has its own zones and the hours of that period
    const g = plain(ctx.planWeekDemand({ hours: hours(), periods: [{ from: MON, to: dates[6], hours: hours('10:00', '12:00') }], demand: [season, z([0], '09:00', '12:00', 1)] }, { start: 540, end: 780 }, 60, season))
    assert.deepStrictEqual(g[0], [null, 9, 9, null])
  },
  'mornings and evenings are split within the week'() {
    const go = (list, pl = {}, shifts = {}) => {
      setData({ employees: list, planning: planning(pl), shifts })
      const done = []
      for (let w = 0; w < 4; w++) done.push(ctx.generateNextWeek(monday(), {}, done))
      return done
    }
    const count = (r, i) => {
      const l = r.rows[i].cells.map((s, d) => Math.sign(ctx.shiftLateness(s, r.dates[d])))
      return [l.filter((x) => x < 0).length, l.filter((x) => x > 0).length]
    }
    // what = label; every shift is a morning or an evening, at most one apart
    const even = (what, done) =>
      done.forEach((r, w) =>
        r.rows.forEach((row, i) => {
          const [m, e] = count(r, i)
          const all = row.cells.filter((s) => ctx.isWorkingType(s)).length
          assert(Math.abs(m - e) <= 1 && m + e === all, what + ': week ' + w + ' E' + i + ' ' + [m, e, all])
        }),
      )
    const zone = (min) => ({ demand: [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '21:00', min }] })
    for (const n of [1, 2, 4, 7]) even(n + ' employees', go(emps(n)))
    even('zone 1', go(emps(4), zone(1)))
    even('zone 2', go(emps(6), zone(2)))
    even('6 days', go(emps(3, { weekWorkingDays: 6, weekWorkingHours: 48 }), zone(1)))
    // With a cover group and rotating rests, both still kept
    const g = go(emps(5).map((e, i) => (i < 2 ? { ...e, coverGroup: 'Υ' } : e)), { rotatingRest: [0, 1, 2, 3, 4] })
    even('group', g)
    g.forEach((r) => {
      assert(!r.warnings.some((w) => w.includes('σειρά')), r.warnings.join())
      for (let d = 0; d < 6; d++) {
        const on = [0, 1].map((i) => r.rows[i].cells[d]).filter((s) => ctx.isWorkingType(s))
        assert(on.length && (on.length < 2 || on[0].start !== on[1].start))
      }
    })
    // 14 hours open: an evening is never followed by a morning without 11 hours
    const long = go(emps(4), { hours: hours('08:00', '22:00'), demand: [{ days: [0, 1, 2, 3, 4, 5], start: '08:00', end: '22:00', min: 1 }] })
    even('14 hours', long)
    // Just enough people: only exchanges between employees get this even
    even('tight', go(emps(5), { hours: hours('08:00', '22:00'), demand: [{ days: [0, 1, 2, 3, 4, 5], start: '08:00', end: '22:00', min: 2 }] }))
    long.forEach((r) =>
      r.rows.forEach((x) =>
        x.cells.forEach((s, d) => {
          const n = x.cells[d + 1]
          if (ctx.isWorkingType(s) && ctx.isWorkingType(n)) assert(ctx.toMinutes(n.start) + 1440 - ctx.toMinutes(s.end) >= 660)
        }),
      ),
    )
    // What the week already has counts
    const pre = Object.fromEntries([0, 1].map((d) => ['100000000_' + dates[d], erg('13:00', '21:00', { locked: true })]))
    const c = count(go(emps(1), {}, pre)[0], 0)
    assert(Math.abs(c[0] - c[1]) <= 1, c.join())
    // Staffing first, with a warning; none for whoever can only work mornings
    const one = go(emps(1), { demand: [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '17:00', min: 1 }] })[0]
    assert.deepStrictEqual(count(one, 0), [5, 0])
    assert(one.warnings.some((w) => w.includes('5 πρωινές και 0 απογευματινές')))
    const av = Object.fromEntries([0, 1, 2, 3, 4, 5].map((d) => [d, { start: '09:00', end: '17:00' }]))
    assert(!go(emps(1, { availability: av }))[0].warnings.some((w) => w.includes('απογευματινές')))
    setData({ employees: Array.from({ length: 30 }, (_, i) => ({ ...emps(1)[0], vat: String(200000000 + i) })), planning: planning(zone(12)) })
    const t = Date.now()
    ctx.generateWeek(monday())
    console.log('     (30 employees, mixed: ' + (Date.now() - t) + ' ms)')
  },
  'rotating rest: moves every week'() {
    // off(i) = rest days per week of an employee, as text
    const weeks = (n, rotatingRest, count, set = () => ({}), pl = {}, shifts = {}, start = MON) => {
      setData({ employees: emps(n).map((e, i) => ({ ...e, ...set(i) })), planning: planning({ rotatingRest, ...pl }), shifts })
      const done = []
      for (let w = 0; w < count; w++) done.push(ctx.generateNextWeek(ctx.parseISODateLocal(start), {}, done))
      const off = (i) => done.map((r) => r.rows[i].cells.map((s, d) => (d < 6 && s && ['AN', 'ΜΕ'].includes(s.type) ? d : '')).join(''))
      return { done, off: (i) => plain(off(i)) }
    }
    const from = (d) => () => ({ rotateFrom: dates[d] })
    const ALL = [0, 1, 2, 3, 4]
    let r = weeks(1, ALL, 7, from(0))
    assert.deepStrictEqual(r.off(0), ['0', '1', '2', '3', '4', '0', '1'])
    assert.deepStrictEqual(plain(r.done.flatMap((x) => x.warnings)), [])
    r = weeks(1, [0, 1, 3], 4, () => ({ rotateFrom: dates[3], restDays: [6] }))
    assert.deepStrictEqual(r.off(0), ['3', '0', '1', '3'], 'only allowed days, fixed Sunday')
    assert.deepStrictEqual(weeks(1, [0, 1, 3], 2, from(2)).off(0), ['3', '0'], 'start on a day that is not allowed')
    assert.deepStrictEqual(weeks(1, ALL, 3, () => ({ rotateFrom: '2026-06-29' })).off(0), ['2', '3', '4'], 'start in the future')
    // Two rests, fixed rests, six days
    r = weeks(1, ALL, 5, () => ({ weekWorkingDays: 4, weekWorkingHours: 32, rotateFrom: MON }))
    assert.deepStrictEqual(r.off(0), ['01', '12', '23', '34', '04'])
    assert.deepStrictEqual(weeks(1, [0], 2, () => ({ restDays: [2, 6] })).off(0), ['2', '2'])
    r = weeks(1, ALL, 2, () => ({ weekWorkingDays: 6 }))
    assert.deepStrictEqual(r.off(0), ['', ''])
    assert.deepStrictEqual(plain(r.done[0].anchors), {})
    // Leave or holiday on the turn: the next day, and then on as if nothing happened
    const k = '100000000_'
    r = weeks(1, ALL, 3, from(0), {}, { [k + dates[0]]: { type: 'ΑΔΚΑΝ' } })
    assert.deepStrictEqual(r.off(0), ['1', '1', '2'])
    assert(r.done[0].warnings.some((w) => w.includes('δεν μπήκε στη σειρά')))
    // 25/12/2026 is a Friday
    assert.deepStrictEqual(weeks(1, ALL, 2, () => ({ rotateFrom: '2026-12-25' }), {}, {}, '2026-12-21').off(0)[0], '0')
    // Staffing comes first
    const both = { demand: [{ days: [0], start: '09:00', end: '17:00', min: 2 }] }
    r = weeks(2, ALL, 2, from(0), both)
    for (const i of [0, 1]) assert(!r.off(i)[0].includes('0') && r.off(i)[1] === '1')
    assert.strictEqual(r.done[0].warnings.filter((w) => w.includes('δεν μπήκε στη σειρά')).length, 2)
    assert(!r.done[0].warnings.some((w) => w.includes('άτομα')), r.done[0].warnings.join())
    // No shortage: balance does not beat the turn, even all together
    r = weeks(6, ALL, 2, from(1))
    for (let i = 0; i < 6; i++) assert.deepStrictEqual(r.off(i), ['1', '2'])
    // A regularly open Sunday is preferred as rest, and worked when needed
    const sun = { hours: hours('09:00', '21:00', { open: '09:00', close: '21:00' }) }
    assert.deepStrictEqual(weeks(1, ALL, 2, from(0), sun).off(0), ['0', '1'])
    r = weeks(4, ALL, 1, () => ({}), { ...sun, demand: [{ days: [6], start: '09:00', end: '17:00', min: 1 }] })
    assert(!r.done[0].warnings.some((w) => w.includes('άτομα')))
    // Automatic start: spread over the staff, or on from the previous week
    r = weeks(5, ALL, 3)
    assert.deepStrictEqual(ALL.map((i) => r.off(i).join()), ['0,1,2', '1,2,3', '2,3,4', '3,4,0', '4,0,1'])
    const before = Object.fromEntries([0, 1, 2, 3, 4, 5].map((d) => [k + ctx.plusDaysISO(dates[d], -7), d === 2 ? { type: 'AN' } : erg('09:00', '17:00')]))
    assert.deepStrictEqual(weeks(1, ALL, 2, () => ({}), {}, before).off(0), ['3', '4'])
    // A displaced rest does not move the automatic start either
    r = weeks(1, ALL, 2, () => ({}), { demand: [{ days: [0], start: '09:00', end: '17:00', min: 1 }] })
    assert(r.off(0)[0] !== '0' && r.off(0)[1] === '1', r.off(0).join())
    // Kept by save, load and import
    setData({ employees: emps(1, { rotateFrom: MON }), planning: planning({ rotatingRest: [3, 0, 3, 6, 9] }) })
    const back = plain(ctx.normalizeLoadedState(plain(ctx.sanitizeStateForPersist(run('data')))))
    assert.deepStrictEqual([back.planning.rotatingRest, back.employees[0].rotateFrom], [[0, 3], MON])
    const merged = plain(ctx.mergeImportedState(back, { employees: [{ vat: back.employees[0].vat, nickName: 'ν' }] }))
    assert.deepStrictEqual([merged.planning.rotatingRest, merged.employees[0].rotateFrom], [[0, 3], MON])
    assert(!('rotatingRest' in planning({ rotatingRest: [] })))
  },
  'dates are written as DD/MM/YYYY'() {
    assert.deepStrictEqual(['2027-02-01', '2027-02', '', undefined].map(ctx.isoToGreek), ['01/02/2027', '02/2027', '', ''])
    const ok = { '01/02/2027': '2027-02-01', '1/2/2027': '2027-02-01', '1-2-27': '2027-02-01', '31.12.2026': '2026-12-31', '01022027': '2027-02-01', ' 29/02/2028 ': '2028-02-29', '': '' }
    Object.entries(ok).forEach(([t, iso]) => assert.strictEqual(ctx.greekToIso(t), iso, t))
    for (const bad of ['29/02/2027', '12/31/2026', '2027-02-01', '1/2', 'x', '0/1/2027', '1/0/2027', '1/1/0001', '010227'])
      assert.strictEqual(ctx.greekToIso(bad), null, bad)
    assert.deepStrictEqual(['2/2027', '02/27', '022027', '13/2027', '1/2/2027'].map((t) => ctx.greekToIso(t, true)), ['2027-02', '2027-02', '2027-02', null, null])
  },
  'settings validation'() {
    const err = (o) => ctx.planDraftError(planning(o))
    assert.strictEqual(err({}), '')
    const per = (from, to) => ({ name: 'p', from, to, hours: hours() })
    assert(err({ periods: [per('2026-01-01', '2026-01-31'), per('2026-01-31', '2026-02-05')] }))
    assert(ctx.planDraftError({ ...planning(), hours: { 0: { open: '25:00', close: '10:00' } } }))
  },
  'quick entry'() {
    const [e] = emps(1)
    const fill = (emp, p, shifts = {}, ds = MON) => {
      setData({ employees: [emp], planning: p, shifts })
      const error = ctx.quickFill(emp.vat, ds)
      const s = run('data').shifts[`${emp.vat}_${ds}`]
      return error || (s ? `${s.start}-${s.end}` : '')
    }
    const away = 'Ο εργαζόμενος δεν είναι διαθέσιμος αυτή την ημέρα'
    const av = (start, end) => ({ ...e, availability: { 0: { start, end } } })
    assert.equal(fill(e, planning()), '09:00-17:00')
    assert.equal(fill(e, undefined), '09:00-17:00')
    assert.equal(fill(av('13:00', '21:00'), planning()), '13:00-21:00')
    assert.equal(fill(av('13:00', '17:00'), planning()), '13:00-17:00') // less than the contract day
    assert.equal(fill(av('22:00', '23:00'), planning()), away)
    assert.equal(fill({ ...e, availability: { 0: null } }, planning()), away)
    assert.equal(fill(e, planning(), {}, dates[6]), 'Η επιχείρηση είναι κλειστή')
    // 11 hours after the previous evening
    assert.equal(fill(e, planning(), { [`${e.vat}_${MON}`]: erg('14:00', '23:00') }, dates[1]), '10:00-18:00')
    // The last day takes the remainder
    const w = { ...e, weekWorkingHours: 25, weekWorkingDays: 3 }
    const plan = plain(ctx.dailyMinutes(w))
    assert(plan[2] > plan[0])
    const two = { [`${e.vat}_${MON}`]: erg('09:00', '17:00'), [`${e.vat}_${dates[1]}`]: erg('09:00', '17:00') }
    setData({ employees: [w], planning: planning(), shifts: two })
    assert.equal(ctx.shiftTotalHours(ctx.defaultShift(w, dates[2])) * 60, plan[2])
    const sun = planning({ specialSundays: [{ date: dates[6], open: '11:00', close: '20:00', min: 1 }] })
    assert.equal(fill(e, sun, {}, dates[6]), '11:00-16:00')
  },
  'edit mode off: the grid is locked'() {
    const [e] = emps(1)
    const key = `${e.vat}_${MON}`
    let prevented = 0
    const opened = []
    const real = ctx.openShiftModal
    ctx.openShiftModal = () => opened.push(1)
    try {
      setData({ employees: [e], planning: planning() })
      const target = { closest: () => ({ dataset: { vat: e.vat, date: MON } }) }
      ctx.handleDayCellClick({ detail: 1 }, e.vat, MON)
      ctx.handleDayCellClick({ detail: 1, ctrlKey: true }, e.vat, MON)
      ctx.openCellMenu({ target, preventDefault: () => prevented++ })
      ctx.handleShiftBarMouseDown({ target, preventDefault: () => prevented++ })
      ctx.timelineRowClick(e.vat, MON)
      assert.equal(run('data').shifts[key], undefined)
      assert.equal(run('selectedCells.length + (dragState ? 1 : 0)') + prevented + opened.length, 0)
      run('_editMode = true')
      ctx.handleDayCellClick({ detail: 1 }, e.vat, MON)
      assert.deepEqual(plain(run('data').shifts[key]), erg('09:00', '17:00'))
      ctx.handleDayCellClick({ detail: 1 }, e.vat, MON)
      ctx.handleDayCellClick({ detail: 2 }, e.vat, MON)
      assert.equal(opened.length, 1)
    } finally {
      run('_editMode = false')
      ctx.openShiftModal = real
    }
  },
  'clear the shown week'() {
    const [a, b] = emps(2)
    b.restDays = [6]
    const k = (e, d) => `${e.vat}_${ctx.plusDaysISO(MON, d)}`
    const shifts = {
      [k(a, -1)]: erg('09:00', '17:00'), // the days around stay
      [k(a, 7)]: erg('09:00', '17:00'),
      [k(a, 0)]: erg('09:00', '17:00'),
      [k(a, 1)]: { type: 'AN' },
      [k(a, 2)]: { type: 'ΑΔΚΑΝ' },
      [k(a, 3)]: erg('09:00', '17:00', { locked: true }),
      [k(b, 4)]: { type: 'ΜΕ' },
      [k(b, 6)]: { type: 'AN' },
    }
    const left = () => Object.keys(run('data').shifts).sort()
    const start = () => {
      setData({ employees: [a, b], planning: planning(), shifts: { ...shifts } })
      run(`viewStart = parseISODateLocal("${MON}")`)
    }
    try {
      start()
      ctx.clearShownWeek() // locked grid
      assert.equal(left().length, 8)
      run('_editMode = true')
      ctx.answer = false
      ctx.asked.length = 0
      ctx.clearShownWeek()
      assert.equal(left().length, 8)
      assert.match(ctx.asked[0], /διαγραφούν 3 εγγραφές[^]*Μένουν 2/)
      ctx.answer = true
      ctx.clearShownWeek()
      assert.deepEqual(left(), [k(a, -1), k(a, 2), k(a, 3), k(a, 7), k(b, 6)].sort())
    } finally {
      ctx.answer = true
      run('_editMode = false; viewStart = null')
    }
  },
  'today goes to Monday at any hour'() {
    setData({})
    const RealDate = run('Date')
    const render = ctx.renderGrid
    ctx.renderGrid = () => {}
    try {
      for (const now of ['2026-06-08T00:10', '2026-06-09T09:00', '2026-06-09T18:00', '2026-06-14T23:50'])
        for (const from of ['2026-06-08', '2026-06-09', '2026-05-28', '2026-07-01', '2026-12-03']) {
          ctx.__now = now
          run('globalThis.RD = Date; Date = class extends RD { constructor(...a) { a.length ? super(...a) : super(__now) } }')
          run('viewStart = parseISODateLocal("' + from + '"); goToday()')
          assert.equal(run('formatDate(viewStart)'), MON, now + ' from ' + from)
          run('Date = RD')
        }
    } finally {
      ctx.Date = RealDate
      ctx.renderGrid = render
      run('viewStart = null')
    }
  },
  'cell menu'() {
    const [e] = emps(1)
    const key = `${e.vat}_${MON}`
    const open = (shifts = {}, p = planning()) => {
      setData({ employees: [e], planning: p, shifts })
      return ctx.cellMenuItems(e, MON)
    }
    const pick = (label, shifts) => {
      const item = open(shifts).find((x) => x.label === label)
      const error = item.run()
      return error || plain(run('data').shifts[key] ?? null)
    }
    assert.deepEqual(pick('Προεπιλεγμένο πρόγραμμα'), erg('09:00', '17:00'))
    assert.deepEqual(pick('Βράδυ'), erg('13:00', '21:00'))
    assert.deepEqual(pick('Ρεπό'), { type: 'AN' })
    assert.deepEqual(pick('Τηλεργασία', { [key]: erg('10:00', '14:00', { locked: true }) }), { type: 'ΤΗΛ', start: '10:00', end: '14:00', locked: true })
    assert.deepEqual(pick('Κανονική άδεια', { [key]: erg('10:00', '14:00', { locked: true }) }), { type: 'ΑΔΚΑΝ' })
    assert.equal(pick('Κλείδωμα', { [key]: erg('10:00', '14:00') }).locked, true)
    assert.equal(pick('Ξεκλείδωμα', { [key]: erg('10:00', '14:00', { locked: true }) }).locked, undefined)
    assert.equal(pick('Εκκαθάριση', { [key]: erg('10:00', '14:00') }), null)
    // Rest rules hold here too
    assert.match(pick('Πρωί', { [key]: erg('13:00', '21:00'), [`${e.vat}_${ctx.plusDaysISO(MON, -1)}`]: erg('15:00', '23:30') }) + '', /11 ώρες/)
    // A week that already breaks the 24h rest must not refuse a rest or a leave
    const full = {}
    for (let d = -7; d < 14; d++) full[`${e.vat}_${ctx.plusDaysISO(MON, d)}`] = erg('09:00', '21:00')
    assert.deepEqual(pick('Ρεπό', { ...full }), { type: 'AN' })
    assert.deepEqual(pick('Άδεια γάμου', { ...full }), { type: 'ΑΔΓΑΜ' })
    full[key] = erg('08:00', '12:00')
    assert.match(pick('Προεπιλεγμένο πρόγραμμα', { ...full }) + '', /24/)
    // Every leave type is offered, what the cell already has is not
    const labels = open({ [key]: { type: 'ΑΔΑΣ', reason: '' } }).map((x) => x.label)
    assert(!labels.includes('Άδεια ασθένειας') && !labels.includes('Κλείδωμα'))
    assert(plain(ctx.ADEIES).every((a) => ['ΜΕ', 'ΑΔΑΣ'].includes(a.code) || labels.includes(a.name)))
    // Closed day: no work offered
    assert(!open({}, planning({ hours: { ...hours(), 0: null } })).some((x) => x.group === 'work'))
  },
  'speed: 30 employees'() {
    setData({ employees: Array.from({ length: 30 }, (_, i) => ({ ...emps(1)[0], vat: String(200000000 + i) })), planning: planning({ demand: [{ days: [0, 1, 2, 3, 4, 5], start: '09:00', end: '21:00', min: 12 }] }) })
    const t = Date.now()
    ctx.generateWeek(monday())
    console.log(`     (${Date.now() - t} ms)`)
  },
}

;(async () => {
  let failed = 0
  for (const [name, fn] of Object.entries(tests)) {
    try {
      await fn()
      console.log('ok  ', name)
    } catch (e) {
      failed++
      console.log('FAIL', name, '\n', e.stack.split('\n').slice(0, 12).join('\n'))
    }
  }
  process.exit(failed ? 1 : 0)
})()
