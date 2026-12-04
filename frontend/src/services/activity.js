export function localDateKey(value = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// Group each event by its own timestamp. A pass booked yesterday can enter
// today, and a visit admitted yesterday can leave today.
export function dailyActivity(visitors, now = new Date()) {
  const today = localDateKey(now);
  if (!today) throw new Error('Invalid report date');
  const onDay = value => Boolean(value) && localDateKey(value) === today;
  const created = visitors.filter(v => onDay(v.createdAt));
  const entries = visitors.filter(v => onDay(v.checkedInAt));
  const exits = visitors.filter(v => onDay(v.checkedOutAt));
  const records = visitors.filter(v => [v.createdAt, v.checkedInAt, v.checkedOutAt].some(onDay));
  const buckets = [0, 0, 0, 0, 0, 0];
  for (const visitor of entries) buckets[Math.floor(new Date(visitor.checkedInAt).getHours() / 4)]++;
  return { created, entries, exits, records, buckets };
}
