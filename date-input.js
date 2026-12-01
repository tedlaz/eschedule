// date-input.js — every date field is shown as DD/MM/YYYY (month fields as MM/YYYY).
// Browsers show type="date" in their own language, so a text field is put in front of it.
// The native field stays behind: it holds the ISO value, fires the events, opens the calendar.

function _greekDateInput(native) {
  native.dataset.greek = '1'
  const month = native.type === 'month'
  const focused = document.activeElement === native
  const what = native.getAttribute('aria-label') || ''

  const box = document.createElement('span')
  box.className = 'date-gr'
  const text = document.createElement('input')
  text.type = 'text'
  text.className = 'date-gr-text'
  text.inputMode = 'numeric'
  text.maxLength = 10
  text.autocomplete = 'off'
  text.placeholder = month ? 'ΜΜ/ΕΕΕΕ' : 'ΗΗ/ΜΜ/ΕΕΕΕ'
  if (what) text.setAttribute('aria-label', what)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'date-gr-btn'
  button.title = 'Ημερολόγιο'
  button.setAttribute('aria-label', 'Ημερολόγιο')
  button.innerHTML =
    '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'

  native.before(box)
  box.append(text, button, native)
  native.tabIndex = -1
  native.setAttribute('aria-hidden', 'true')
  if (native.id) {
    text.id = `${native.id}Text`
    const label = document.querySelector(`label[for="${native.id}"]`)
    if (label) label.htmlFor = text.id
  }

  // The rest of the code reads and writes native.value: keep the text in step with it
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  const show = () => (text.value = isoToGreek(own.get.call(native)))
  Object.defineProperty(native, 'value', {
    configurable: true,
    get: () => own.get.call(native),
    set: (v) => {
      own.set.call(native, v)
      show()
    },
  })
  native.addEventListener('input', show)
  native.addEventListener('change', show)
  show()

  text.addEventListener('change', (e) => {
    e.stopPropagation()
    const iso = greekToIso(text.value, month)
    if (iso === null) {
      alert(`Μη έγκυρη ημερομηνία: ${text.value} (μορφή ${text.placeholder})`)
      show()
      return
    }
    if (iso === native.value) {
      show()
      return
    }
    native.value = iso
    native.dispatchEvent(new Event('input', { bubbles: true }))
    native.dispatchEvent(new Event('change', { bubbles: true }))
  })
  // Typing belongs to the text field until it is complete
  text.addEventListener('input', (e) => e.stopPropagation())
  button.addEventListener('click', () => {
    try {
      native.showPicker()
    } catch {
      text.focus() // no calendar in this browser
    }
  })
  if (focused) text.focus({ preventScroll: true })
}

function _greekDateInputs(root) {
  root.querySelectorAll('input[type="date"]:not([data-greek]), input[type="month"]:not([data-greek])').forEach(_greekDateInput)
}

_greekDateInputs(document)
// Also the fields that are rendered later (planning modal)
new MutationObserver((list) => {
  if (list.some((m) => m.addedNodes.length)) _greekDateInputs(document)
}).observe(document.body, { childList: true, subtree: true })
