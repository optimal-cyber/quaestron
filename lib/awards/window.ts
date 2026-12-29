/**
 * Last day an award search covers: today, in UTC.
 *
 * Call it once per request. A module-level constant would freeze the date for
 * the life of a warm serverless instance.
 */
export function awardSearchEndDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}
