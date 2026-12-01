# eSchedule

A **client-side only** Greek work scheduling app: weekly shifts, leave, business hours, staffing zones, automatic scheduling, public holidays and hour summaries. It does no payroll and no attendance-card processing.

[Live demo](https://tedlaz.github.io/eschedule)

## Features

- **Week grid and day popup** — drag a shift to move or resize it (it stops at opening and closing), drag it up or down to carry it to another day or employee, click to edit. Drag names to reorder employees
- **Edit mode** — with the Επεξεργασία button off, the grid and the day popup cannot be changed. On, one click fills an empty cell with the employee's default shift, a double click edits a filled one
- **Clear the week** — empties the days on screen, except leave and locked cells
- **Right click** — all options of a cell: shifts, telework, rest, every leave type, lock, clear
- **Business hours** — per weekday, with periods of different hours; shifts outside them ask first
- **Open Sundays** — up to 5 hours without consequences; more than that owes an extra rest day the following week
- **Public holidays** — detected automatically (`argies.js`); a holiday does not count as a rest day unless it falls on a fixed one
- **Rest days, availability and departure date** per employee
- **Staffing zones** — people required per day and hour, shown against the people present
- **Automatic schedule** — 1 to 4 weeks, equal hours per day from the contract, fair mornings, evenings and Saturdays, locked cells left alone, shortages explained. Nothing is stored before it is applied
- **Leaves of a month** — all employees in one table
- **Schedule check** — 11-hour and 24-hour rest, hours, availability, staffing
- **Hour summary** — normal, additional and overtime hours, by day, Sunday, holiday and night
- **Import** JSON and XLSX (Εργάνη), **export** JSON, **print** to PDF

## Run

No build step and no backend. Open `index.html` in a modern browser, or serve the folder:

```bash
npx serve .
# or
python -m http.server
```

## Tests

```bash
node test-planning.js           # check
node test-planning.js --stamp   # before every push: renews the ?v= of the files in index.html
```

## Persistence

Everything stays in the browser, in `localStorage` (`eschedule_state_v1`) and IndexedDB. If the stored data cannot be loaded, nothing is written over it. Keep a backup with **Πρόγραμμα → Αποθήκευση** and bring it back with **Πρόγραμμα → Φόρτωση**.

## File structure

| File | Purpose |
| --- | --- |
| `index.html` | Page, dialogs and start-up script |
| `style.css`, `theme.css` | Layout; colours and motion |
| `config.js`, `payroll.js` | Settings; night and hour thresholds |
| `adeies.js`, `argies.js` | Leave types; public holidays |
| `app-state.js`, `data-storage.js` | State; saving and loading |
| `date-utils.js`, `hours-calc.js`, `shift-helpers.js` | Dates, hours, shift types |
| `employees.js`, `shifts.js`, `selection.js` | Employee form, shift form and rest rules, multi-selection |
| `planning.js`, `planning-ui.js` | Hours, staffing and generator; their screens |
| `schedule.js`, `grid.js`, `timeline.js`, `fx.js` | Week logic, week grid, day popup and dragging, animations |
| `import-data.js`, `print-schedule.js` | Import, printing |
| `xlsx.full.min.js` | SheetJS, for XLSX files |
| `test-planning.js` | Tests |

Conventions and data structures are in [CLAUDE.md](CLAUDE.md).
