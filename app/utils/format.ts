/**
 * Formatting the analyses pages share: a timestamp as something a person reads,
 * a duration, and a computed statistic.
 *
 * All three take the API's own strings and numbers rather than `Date` objects, so
 * the caller never has to parse before it can render.
 */

/** Locale-aware and grouped, so a row count reads as `1,204` rather than `1204`. */
const integers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

/**
 * A computed measure. Four decimals is the point where a mean stops telling you
 * anything more and starts widening the column; grouping keeps a large variance
 * readable.
 */
const measures = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 })

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

/** The breakpoints a relative time steps through, largest unit first. */
const DIVISIONS = [
  { unit: 'second' as const, seconds: 60 },
  { unit: 'minute' as const, seconds: 60 * 60 },
  { unit: 'hour' as const, seconds: 60 * 60 * 24 },
  { unit: 'day' as const, seconds: 60 * 60 * 24 * 7 }
]

export function formatCount(value: number): string {
  return integers.format(value)
}

/** e.g. `1.4 MB`. Bytes below a kilobyte are not worth a decimal. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  const units = ['KB', 'MB', 'GB']
  let size = bytes / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(1)} ${units[unit]}`
}

export function formatMeasure(value: number): string {
  return measures.format(value)
}

/**
 * An ISO timestamp as `2 minutes ago`, falling back to a date once it is old
 * enough that "8 days ago" is less useful than the day itself.
 *
 * The API's timestamps are timezone-aware, so `Date.parse` lands on the right
 * instant whatever the browser's own zone is.
 */
export function formatWhen(iso: string): string {
  const parsed = Date.parse(iso)
  // Rendered rather than thrown: this is display code, and the schema that let
  // the value through is where a malformed timestamp should have been caught.
  if (Number.isNaN(parsed)) return iso

  const elapsed = (parsed - Date.now()) / 1000

  for (const division of DIVISIONS) {
    if (Math.abs(elapsed) < division.seconds) {
      const scale = division.unit === 'second' ? 1 : division.seconds / 60
      return relative.format(Math.round(elapsed / scale), division.unit)
    }
  }

  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  })
}

/** An ISO timestamp in full, for the `title` behind a relative one. */
export function formatExact(iso: string): string {
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString()
}
