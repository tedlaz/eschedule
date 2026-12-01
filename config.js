// ============================================================
// eSchedule — User Configuration
// ============================================================

// ============================================================
// Timeline Segment Colors (Payroll Categories)
// Edit these to customize the appearance of shift bars in the timeline view.
// Format: any CSS background, with light-dark(light theme, dark theme)
// ============================================================

window.TIMELINE_COLORS = {
  within: 'linear-gradient(135deg, light-dark(#4caf50, #8fa8ff), light-dark(#388e3c, #8fa8ff))', // Εντός
  additional: 'linear-gradient(135deg, light-dark(#2196f3, #5cc8f0), light-dark(#1976d2, #5cc8f0))', // Πρόσθετη
  ye: 'linear-gradient(135deg, light-dark(#ff9800, #f7e57a), light-dark(#f57c00, #f7e57a))', // Υπερεργασία
  yp: 'linear-gradient(135deg, light-dark(#f44336, #fb7f72), light-dark(#d32f2f, #fb7f72))', // Υπερωρίες
  illegal: 'linear-gradient(135deg, light-dark(#c62828, #ea7fe0), light-dark(#880e4f, #ea7fe0))', // Παράνομη
}

// ============================================================
// Validation Rules
// ============================================================

window.MAX_SHIFT_HOURS = 13 // Maximum hours per shift (including split shifts)
