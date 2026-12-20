import { useShowCost } from '../app/prefs';
import { compact, cost, counted, exact } from '../lib/format';
import { useHeatmap, useHours } from '../lib/queries';
import type { HeatDay, HourCell } from '../lib/types';
import { ChartCard } from './ChartCard';
import { heatWeeks, hourMatrix, level, WEEKDAYS, type HeatCell } from './series';
import s from './analytics.module.css';

type Range = { from?: number; to?: number };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function Scale() {
  return (
    <div className={s.scale} aria-hidden>
      Less
      {[0, 1, 2, 3, 4].map((l) => (
        <span key={l} className={s.cell} data-level={l} />
      ))}
      More
    </div>
  );
}

/** Month of the week's first day; the caller prints it only when it changes. */
function monthOf(week: HeatCell[] | undefined): string {
  const first = week?.[0];
  return first ? (MONTHS[Number(first.day.slice(5, 7)) - 1] ?? '') : '';
}

/** A year of weeks: the most the calendar draws. Older days stay in the table view. */
export const MAX_WEEKS = 53;

function Calendar({ days, from }: { days: HeatDay[]; from: number | undefined }) {
  const showCost = useShowCost();
  const every = heatWeeks(days, from, Date.now());
  const weeks = every.slice(-MAX_WEEKS);
  return (
    <div className={s.calendarWrap}>
      <div className={s.calendar} role="img" aria-label="Calendar of messages per day. The table view lists every day.">
        <div className={s.weekdayCol} aria-hidden>
          <span />
          {WEEKDAYS.map((d, i) => (
            <span key={d}>{i % 2 === 1 ? d : ''}</span>
          ))}
        </div>
        {weeks.map((week, w) => (
          <div key={week[0]?.day ?? w} className={s.week}>
            <span className={s.month}>{monthOf(week) !== monthOf(weeks[w - 1]) ? monthOf(week) : ''}</span>
            {week.map((c) => (
              <span
                key={c.day}
                className={s.cell}
                data-level={c.level}
                data-future={c.future || undefined}
                title={c.future ? undefined : `${c.day}: ${counted(c.messages, 'message')}, ${compact(c.tokens)} tokens${showCost ? `, ${cost(c.cost_micros)}` : ''}`}
              />
            ))}
          </div>
        ))}
      </div>
      <Scale />
      {every.length > weeks.length && <p className={s.calendarNote}>Showing the last {MAX_WEEKS} weeks. The table view lists every day.</p>}
    </div>
  );
}

export function HeatmapCard({ range }: { range: Range }) {
  const query = useHeatmap(range);
  const showCost = useShowCost();
  return (
    <ChartCard<HeatDay[]>
      title="Activity calendar"
      subtitle="Messages per day"
      span={8}
      height={150}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => {
        const busiest = d.reduce((a, b) => (b.messages > a.messages ? b : a));
        return `Active on ${counted(d.length, 'day')}. Busiest: ${busiest.day} with ${counted(busiest.messages, 'message')}.`;
      }}
      chart={(d) => <Calendar days={d} from={range.from} />}
      table={(d) => ({
        columns: [{ label: 'Day' }, { label: 'Messages', numeric: true }, { label: 'Tokens', numeric: true }, ...(showCost ? [{ label: 'Cost', numeric: true }] : [])],
        rows: [...d].reverse().map((x) => [x.day, exact(x.messages), compact(x.tokens), ...(showCost ? [cost(x.cost_micros)] : [])]),
      })}
    />
  );
}

function hourLabel(h: number): string {
  return `${String(h).padStart(2, '0')}:00`;
}

function Hours({ cells }: { cells: HourCell[] }) {
  const { rows, max } = hourMatrix(cells);
  return (
    <div className={s.hoursWrap}>
      <div className={s.hours} role="img" aria-label="Messages by weekday and hour. The table view lists every cell.">
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className={s.hourTick} aria-hidden>
            {h % 6 === 0 ? String(h).padStart(2, '0') : ''}
          </span>
        ))}
        {rows.map((row, wd) => [
          <span key={`l${wd}`} className={s.hourDay} aria-hidden>
            {WEEKDAYS[wd]}
          </span>,
          ...row.map((v, h) => (
            <span key={`${wd}-${h}`} className={s.hourCell} data-level={level(v, max)} title={`${WEEKDAYS[wd]} ${hourLabel(h)}: ${counted(v, 'message')}`} />
          )),
        ])}
      </div>
      <Scale />
    </div>
  );
}

export function HoursCard({ range }: { range: Range }) {
  const query = useHours(range);
  return (
    <ChartCard<HourCell[]>
      title="When you work"
      subtitle="Messages by weekday and hour"
      span={4}
      height={150}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => {
        const peak = d.reduce((a, b) => (b.messages > a.messages ? b : a));
        return `Peak: ${WEEKDAYS[peak.weekday] ?? ''} at ${hourLabel(peak.hour)}.`;
      }}
      chart={(d) => <Hours cells={d} />}
      table={(d) => ({
        columns: [{ label: 'Weekday' }, { label: 'Hour' }, { label: 'Messages', numeric: true }],
        rows: [...d].sort((a, b) => b.messages - a.messages).map((c) => [WEEKDAYS[c.weekday] ?? '', hourLabel(c.hour), exact(c.messages)]),
      })}
    />
  );
}
