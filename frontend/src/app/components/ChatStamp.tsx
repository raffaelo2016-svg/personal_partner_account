import { MOSCOW_TIME_ZONE, parseApiDate } from '../utils/formatDate';

function formatters(timeZone: string) {
  const options = { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone } as const;
  return {
    full: new Intl.DateTimeFormat('ru-RU', { ...options, year: 'numeric' }),
    compact: new Intl.DateTimeFormat('ru-RU', { ...options, year: '2-digit' }),
  };
}

// Reuse both formatters across all rows of the staff inbox.
const moscow = formatters(MOSCOW_TIME_ZONE);

/** Keep the date visible even when the start of the day has scrolled away. */
export default function ChatStamp({ iso, zone = MOSCOW_TIME_ZONE, compact = false }: {
  iso: string;
  zone?: string;
  compact?: boolean;
}) {
  const date = parseApiDate(iso);
  if (Number.isNaN(date.getTime())) return <>—</>;
  const stamp = zone === MOSCOW_TIME_ZONE ? moscow : formatters(zone);
  const full = stamp.full.format(date);
  const label = compact ? stamp.compact.format(date) : full;
  return (
    <time className="whitespace-nowrap tabular-nums" dateTime={date.toISOString()} title={full}>
      {label}
    </time>
  );
}
