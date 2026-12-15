import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format, isToday, startOfDay, addDays, differenceInMinutes } from 'date-fns';
import { EventTooltip, DateTooltip } from '../ui/tooltip';

const HOUR_HEIGHT = 48; // px per hour
const MIN_EVENT_MINUTES = 30; // events with no/zero duration still get a visible block

const DEFAULT_RANGES = {
  week: { slotMinTime: '00:00:00', slotMaxTime: '24:00:00' },
  day: { slotMinTime: '00:00:00', slotMaxTime: '24:00:00' },
};

// '06:30:00' -> 390
function timeToMinutes(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const [h, m = '0'] = value.split(':');
  const minutes = Number(h) * 60 + Number(m);
  return Number.isFinite(minutes) ? minutes : fallback;
}

// Events that belong in the all-day row instead of the timed grid
function isAllDayRowEvent(event) {
  if (event.allDay) return true;
  const end = event.end || event.start;
  return differenceInMinutes(end, event.start) >= 24 * 60;
}

/**
 * Clip each timed event to this day and return minute offsets from midnight.
 */
function getDaySegments(events, day) {
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);

  return events
    .map((event) => {
      const start = event.start;
      let end = event.end && event.end > start ? event.end : start;
      if (differenceInMinutes(end, start) < MIN_EVENT_MINUTES) {
        end = new Date(start.getTime() + MIN_EVENT_MINUTES * 60000);
      }
      if (end <= dayStart || start >= dayEnd) return null;

      const segStart = start < dayStart ? dayStart : start;
      const segEnd = end > dayEnd ? dayEnd : end;
      return {
        event,
        startMin: differenceInMinutes(segStart, dayStart),
        endMin: differenceInMinutes(segEnd, dayStart),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
}

/**
 * Side-by-side layout for overlapping events: group overlapping segments into
 * clusters, put each segment in the first free lane, and share the width equally.
 */
function layoutSegments(segments) {
  const laidOut = [];
  let cluster = [];
  let lanes = [];
  let clusterEnd = -1;

  const flush = () => {
    cluster.forEach((s) => { s.laneCount = lanes.length; });
    laidOut.push(...cluster);
    cluster = [];
    lanes = [];
  };

  segments.forEach((seg) => {
    if (seg.startMin >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    let lane = lanes.findIndex((laneEnd) => laneEnd <= seg.startMin);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(seg.endMin);
    } else {
      lanes[lane] = seg.endMin;
    }
    const placed = { ...seg, lane };
    cluster.push(placed);
    clusterEnd = Math.max(clusterEnd, seg.endMin);
  });
  flush();
  return laidOut;
}

function TimeGrid({
  days,
  events,
  settings,
  viewKey, // 'week' | 'day'
  onEventClick,
  onEventModalOpen,
  onDateClick,
  showDayHeaders = true,
}) {
  const scrollRef = useRef(null);
  const [now, setNow] = useState(() => new Date());

  const range = { ...DEFAULT_RANGES[viewKey], ...(settings.viewSpecificSettings?.[viewKey] || {}) };
  const minMinute = Math.max(0, timeToMinutes(range.slotMinTime, 0));
  const maxMinute = Math.min(24 * 60, Math.max(minMinute + 60, timeToMinutes(range.slotMaxTime, 24 * 60)));
  const totalMinutes = maxMinute - minMinute;
  const gridHeight = (totalMinutes / 60) * HOUR_HEIGHT;
  const pxPerMinute = HOUR_HEIGHT / 60;

  const timeFmt = settings.timeFormat === '24h' ? 'HH:mm' : 'h:mm a';
  const hourLabelFmt = settings.timeFormat === '24h' ? 'HH:mm' : 'h a';

  // Refresh the "now" line every minute
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  // Scroll to the configured start time when the view or date range changes
  const firstDayKey = days[0]?.toISOString();
  useEffect(() => {
    if (!scrollRef.current) return;
    const target = timeToMinutes(settings.scrollTime, minMinute);
    scrollRef.current.scrollTop = Math.max(0, (target - minMinute) * pxPerMinute);
  }, [firstDayKey, viewKey, settings.scrollTime, minMinute, pxPerMinute]);

  const { allDayByDay, timedByDay } = useMemo(() => {
    const allDayEvents = events.filter(isAllDayRowEvent);
    const timedEvents = events.filter((e) => !isAllDayRowEvent(e));
    return {
      allDayByDay: days.map((day) => {
        const d0 = startOfDay(day);
        return allDayEvents.filter((e) => startOfDay(e.start) <= d0 && startOfDay(e.end || e.start) >= d0);
      }),
      timedByDay: days.map((day) => layoutSegments(getDaySegments(timedEvents, day))),
    };
  }, [events, days]);

  const hasAllDay = settings.allDaySlot !== false && allDayByDay.some((list) => list.length > 0);

  const hours = [];
  for (let m = Math.ceil(minMinute / 60) * 60; m < maxMinute; m += 60) hours.push(m);

  const clickHandlerFor = (event, day) => {
    const mode = settings.eventInteractionMode || 'auto';
    if (mode === 'tooltip') {
      return () => onEventClick && onEventClick(event.id, format(day, 'yyyy-MM-dd'));
    }
    return () => onEventModalOpen && onEventModalOpen(event);
  };

  const withTooltip = (event, key, node, triggerClassName) => {
    if (!settings.showEventTooltips || settings.eventInteractionMode === 'modal') {
      return <div key={key} className={triggerClassName}>{node}</div>;
    }
    return (
      <EventTooltip key={key} event={event} delay={settings.tooltipDelay} triggerClassName={triggerClassName}>
        {node}
      </EventTooltip>
    );
  };

  const gridCols = { gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` };

  return (
    <div className="h-full flex flex-col">
      {/* Day headers */}
      {showDayHeaders && (
        <div className="grid border-b border-border" style={gridCols}>
          <div className="border-r border-border" />
          {days.map((day) => {
            const header = (
              <div className="p-2 text-center border-r border-border last:border-r-0 cursor-pointer hover:bg-muted/30">
                <div className="text-sm font-medium text-muted-foreground">{format(day, 'EEE')}</div>
                <div className={`text-lg font-semibold ${isToday(day) ? 'text-blue-600 dark:text-blue-400' : ''}`}>
                  {format(day, 'd')}
                </div>
              </div>
            );
            return settings.showDateTooltips ? (
              <DateTooltip key={day.toISOString()} date={day} onDateClick={onDateClick} triggerClassName="block">
                {header}
              </DateTooltip>
            ) : (
              <div key={day.toISOString()} onClick={() => onDateClick && onDateClick(day)}>{header}</div>
            );
          })}
        </div>
      )}

      {/* All-day row */}
      {hasAllDay && (
        <div className="grid border-b border-border" style={gridCols}>
          <div className="border-r border-border text-[10px] text-muted-foreground text-right pr-2 pt-1">all-day</div>
          {days.map((day, i) => (
            <div key={day.toISOString()} className="border-r border-border last:border-r-0 p-1 space-y-1 min-w-0">
              {allDayByDay[i].map((event) =>
                withTooltip(
                  event,
                  `${event.id}-${day.toISOString()}`,
                  <div
                    className="rounded px-2 py-0.5 text-xs truncate cursor-pointer hover:opacity-80"
                    style={{ backgroundColor: event.color, color: event.textColor || 'white' }}
                    onClick={clickHandlerFor(event, day)}
                  >
                    {event.title}
                  </div>,
                  'block w-full min-w-0'
                )
              )}
            </div>
          ))}
        </div>
      )}

      {/* Scrollable timed grid */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="grid relative" style={{ ...gridCols, height: gridHeight }}>
          {/* Hour labels */}
          <div className="relative border-r border-border">
            {hours.map((m) => (
              <div
                key={m}
                className="absolute right-2 text-[10px] text-muted-foreground -translate-y-1/2"
                style={{ top: (m - minMinute) * pxPerMinute }}
              >
                {m === minMinute ? '' : format(new Date(2000, 0, 1, m / 60), hourLabelFmt)}
              </div>
            ))}
          </div>

          {/* Day columns */}
          {days.map((day, i) => {
            const nowMin = now.getHours() * 60 + now.getMinutes();
            const showNow = isToday(day) && nowMin >= minMinute && nowMin <= maxMinute;

            return (
              <div
                key={day.toISOString()}
                className={`relative border-r border-border last:border-r-0 ${isToday(day) ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}`}
              >
                {/* Hour gridlines */}
                {hours.map((m) => (
                  <div
                    key={m}
                    className="absolute left-0 right-0 border-t border-border/60"
                    style={{ top: (m - minMinute) * pxPerMinute }}
                  />
                ))}

                {/* Events */}
                {timedByDay[i].map((seg) => {
                  const top = Math.max(seg.startMin, minMinute);
                  const bottom = Math.min(seg.endMin, maxMinute);
                  if (bottom <= top) return null; // entirely outside visible hours
                  const { event } = seg;
                  const height = Math.max((bottom - top) * pxPerMinute, 18);
                  const widthPct = 100 / seg.laneCount;
                  const style = {
                    top: (top - minMinute) * pxPerMinute,
                    height,
                    left: `calc(${seg.lane * widthPct}% + 2px)`,
                    width: `calc(${widthPct}% - 4px)`,
                  };
                  const short = height < 36;
                  const block = (
                    <div
                      className="h-full w-full rounded px-1.5 py-0.5 text-xs overflow-hidden cursor-pointer hover:opacity-90 border border-white/40"
                      style={{ backgroundColor: event.color, color: event.textColor || 'white' }}
                      onClick={clickHandlerFor(event, day)}
                    >
                      <div className={`font-medium ${short ? 'truncate' : ''}`}>
                        {event.title}
                        {short && <span className="font-normal opacity-90">, {format(event.start, timeFmt)}</span>}
                      </div>
                      {!short && (
                        <div className="opacity-90 truncate">
                          {format(event.start, timeFmt)} – {format(event.end || event.start, timeFmt)}
                        </div>
                      )}
                    </div>
                  );
                  return (
                    <div key={`${event.id}-${day.toISOString()}`} className="absolute z-10" style={style}>
                      {withTooltip(event, 'inner', block, 'block h-full w-full')}
                    </div>
                  );
                })}

                {/* Current time indicator */}
                {showNow && (
                  <div
                    className="absolute left-0 right-0 z-20 border-t-2 border-red-500 pointer-events-none"
                    style={{ top: (nowMin - minMinute) * pxPerMinute }}
                  >
                    <div className="absolute -left-1 -top-[5px] w-2 h-2 rounded-full bg-red-500" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default TimeGrid;
