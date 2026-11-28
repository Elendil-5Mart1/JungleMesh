//* Dates of the messages: day separators of the conversations (desktop and phone)
// In the language of the system, like the times: no text to translate.

const DAY_MS = 24 * 60 * 60_000

const midnight = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0)

export const sameDay = (a: number, b: number): boolean => midnight(a) === midnight(b)

// "Today", "Yesterday", or the full date
export const dayLabel = (ts: number): string => {
  // Rounded: a day with a clock change lasts 23 or 25 hours
  const days = Math.round((midnight(ts) - midnight(Date.now())) / DAY_MS)
  let label = ''
  if (days === 0 || days === -1) {
    // Hermes (the phone's engine) has no RelativeTimeFormat: the date is shown instead
    if (typeof Intl !== 'undefined' && 'RelativeTimeFormat' in Intl) {
      label = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(days, 'day')
    }
  }
  label ||= new Date(ts).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  return label.charAt(0).toUpperCase() + label.slice(1)
}
