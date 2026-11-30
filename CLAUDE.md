# eSchedule — Claude Instructions

## Project Summary
Greek work schedule management app. **Client-side only** — no build step, no backend, no framework.
- Pure HTML + CSS + Vanilla JavaScript
- All JS is globally scoped (no ES modules)
- State persisted via `localStorage` + `IndexedDB` (storage key: `eschedule_state_v1`)
- Purpose: schedule creation and checking (no attendance-card features, no payroll/monetary features)

## Critical Rules
- Do not introduce ES modules, bundlers, or frameworks
- After changing any `.js` or `.css`, run `node test-planning.js --stamp` (browsers would mix cached and new files)
- All globals are intentional — do not wrap in IIFEs or modules
- Do not add a backend or server-side code

## Script Load Order (`index.html`)
Scripts must be loaded in this exact order (dependencies flow downward):

```
config.js → adeies.js → argies.js → app-state.js → date-utils.js →
data-storage.js → payroll.js → hours-calc.js → shift-helpers.js →
employees.js → shifts.js → planning.js → schedule.js → timeline.js →
import-data.js → print-schedule.js → grid.js → selection.js → planning-ui.js → fx.js
```

App initialisation is an inline `<script>` block at the end of `index.html` (no separate `app.js`).

## Key Files

| File | Role |
|------|------|
| `index.html` | Single-page UI — all modals, layout, and inline init script |
| `style.css` | All styles |
| `app-state.js` | Global `data` object, `DAYS`, `DAY_ABBREV`, `currentWeekStart`, selection state |
| `config.js` | `window.DEFAULT_BUSINESS_HOURS`, `window.MAX_SHIFT_HOURS`, timeline colors |
| `adeies.js` | `window.ADEIES` — absence type definitions |
| `argies.js` | Greek Easter algorithm + public holiday list (`greekAllHolidaysForYear`) |
| `date-utils.js` | `getMonday`, `formatDate`, `formatDisplayDate`, `autoDetectGreekHolidaysForWeek`, `getRestDaysForEmployee` |
| `data-storage.js` | `saveData`, `loadData`, `normalizeLoadedState`, `sanitizeStateForPersist`, `resetAllData` |
| `payroll.js` | `PAYROLL_RULES` (night hours, daily/weekly thresholds only), `getRule()` |
| `hours-calc.js` | `toMinutes`, `calculateWeekHours`, `calculateShiftHours` |
| `shift-helpers.js` | `isWorkingType`, `isNonWorkingType`, `isPaidAbsenceType`, `absenceLabel`, `employeeLabel` |
| `employees.js` | `openEmployeeModal`, `saveEmployee`, `deleteEmployee` |
| `shifts.js` | `openShiftModal`, `saveShift`, `clearShift`, `toggleShiftFields`, validation |
| `schedule.js` | `ensureRestShiftsForWeek`, `copyPreviousWeekToCurrentWeek`, company name |
| `grid.js` | Bar-style grid renderer; `viewStart`, `changeView()`, summary modal, schedule check |
| `timeline.js` | Timeline modal and drag handlers |
| `selection.js` | Multi-cell selection (`selectedCells`, `isMultiSelectMode`) |
| `planning.js` | Business hours, availability, staffing demand, weekly generator (no DOM) |
| `planning-ui.js` | Planning modal, employee planning fields, generator preview |
| `theme.css` | Look and motion, loaded last. Flat blue-grey palette in `:root` |
| `fx.js` | Animations and the "now" line; wraps the render functions, changes no data |
| `test-planning.js` | `node test-planning.js` — run after touching planning or storage |
| `import-data.js` | JSON schedule import and state merge |
| `print-schedule.js` | Print-to-PDF via hidden iframe |

## Data Structures

### Global `data` object (defined in `app-state.js`)
```js
{
  employees: [],
  companyName: '',
  weekHolidays: {},        // key: "YYYY-MM-DD" → array of day indices 0–6
  customHolidayNames: {},  // key: "YYYY-MM-DD" → string
  shifts: {},              // key: "employeeVat_YYYY-MM-DD" → shift object
  planning: { hours?, periods, closedOnHolidays, demand, specialSundays }, // optional
}
```

### Employee Object
```js
{ vat, nickName, weekWorkingHours, weekWorkingDays, restDays?, availability?, noOpenSundays?, leftOn? }
```

### Shift Object
```js
{ type, start, end, start2?, end2?, type2?, locked? }
```
Shift key format: `"${emp.vat}_YYYY-MM-DD"`

### Shift Types
- `ΕΡΓ` — Regular work
- `ΤΗΛ` — Telework
- `AN` — Rest
- `ΜΕ` — Non-work (part-time off)
- Absence codes from `window.ADEIES` (e.g. `ΑΔΚΑΝ`, `ΑΔΑΣ`)

## Grid Rendering (`grid.js`)
- `viewStart`: leftmost day shown (can be any day, not just Monday)
- `changeView(dayDelta)`: shifts view, keeps `currentWeekStart` synced to Monday
- Navigation buttons: ◀◀(-7) ◀(-1) [date range display] ▶(+1) ▶▶(+7)
- Each cell is a horizontal axis from opening (left) to closing (right): `dayAxis()`, `segGeom()`. 0–24 without business hours
- Column width is proportional to opening hours (`dayColumnWidths`); closed days are narrow
- Parts outside hours are clipped with a red edge (`seg-out-l/r`)
  - `seg-work` (blue), `seg-tel` (teal), `seg-holiday` (orange), `seg-rest` (gray stripes)
  - Bars are dragged with the day popup's handlers (`handleShiftBarMouseDown`, `_gridMouseDown`); the footer shows people per hour (`hourlyStaff`, shared with the popup)
  - Hover title shows `HH:MM–HH:MM` per segment

## Schedule Rules (`payroll.js`)
Night-work and hour threshold rules only (no monetary calculations):
- Night window: 22:00–06:00
- Daily thresholds: 8h (ΥΕ), 9h (ΥΠ), 11h (illegal)
- Weekly thresholds: 40h (normal max), 45h (ΥΕ max)
- Accessed via `getRule(key)` throughout the codebase

## Rest Days
`getRestDaysForEmployee()` returns `emp.restDays`, or `[5, 6]` (Sat, Sun) when absent.
`[]` means rotating rest days: no rest is auto-filled.
A public holiday never counts as rest (`holidayNotRest`), except Sunday, the employee's fixed rest day, or a weekday the shop is always closed: the rest goes to another day (`holidayRestStatus`).

## Planning
Business hours are per weekday. There are no shift templates: shift length comes from the contract (`dailyMinutes`: equal days, the remainder on the last day), times from the staffing zones. For fixed times use the employee's availability. Mornings and evenings are shared fairly over the previous 8 weeks (`shiftLateness`).
Shifts outside business hours or availability only warn (`confirmPlanning`); the generator never creates them.
Without `planning.hours` there is no business-hours check.
`planning.specialSundays` (`{date, open, close, min, staff?}`): work there is outside the week's days and the 24h-rest check; over 5h owes one extra rest day next week (`sundayRestDebt`). The generator gives everyone available a shift of up to 5h (`staff: 'min'`: only as needed).
`normalizePlanning` / `employeePlanningFields` whitelist the stored fields: add new ones there or they are lost on save.

`leftOn` is the last day of work (`isEmployed`); lists for given days use `visibleEmployees`. `locked` cells are never changed by the generator (manual edits are free).
`moveShift` carries a shift to another day or employee: all rules are checked with both cells changed, all or nothing.

## Summary Modal
Open Sundays (`specialSundays`) count only as premium: outside weekly hours, never weekly overtime (`_roundRobinWeek`).
`openSummaryModal()` / `renderSummary()` in `grid.js`:
- One table per month: employee → weeks → days, unfolded on click
- Columns: contract, total, then each hour category by work day / holiday / Sunday and day / night
- Calculation: `_roundRobinWeek()` and `_classifyDayHours()` in `grid.js`

## UI / Modals
All modals are defined inline in `index.html`. Currently active modals:
1. `employeeListModal` — employee list
2. `employeeModal` — add/edit employee (VAT, name, hours/week, days/week)
3. `shiftModal` — edit one shift cell
4. `scheduleModal` — load/save/check/print schedule (tabbed)
5. `summaryModal` — hour summary per employee (week/month view)
6. `timelineModal` — day timeline with drag handlers
7. `leavesModal` — leaves of a month
8. `planningModal` — hours, staffing zones, open Sundays
9. `importModal` — merge or replace, after `parseStateFile` has accepted the file
10. `generatorModal` — weekly generator preview (1–4 weeks)

## Running Locally
```bash
npx serve .
# or
python -m http.server
```
Open `index.html` in any modern browser. No build step required.
