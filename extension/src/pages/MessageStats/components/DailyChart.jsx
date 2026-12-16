import React, { useState } from 'react';
import { niceScale } from '../utils/reportModel';

// Validated pair (dataviz validator): grape / aqua, stepped for each mode.
const RECEIVED = 'bg-[#5B3BEA] dark:bg-[#9887ef]';
const SENT = 'bg-[#00b894] dark:bg-[#00a888]';

const shortDate = (key) => {
  const [, m, d] = key.split('-');
  return `${Number(m)}/${Number(d)}`;
};

const LegendItem = ({ swatch, label }) => (
  <span className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
    <span className={`h-2.5 w-2.5 rounded-sm ${swatch}`} aria-hidden="true" />
    {label}
  </span>
);

/**
 * Messages received and sent per day as paired bars. Hovering or focusing a
 * day shows its numbers; the table view lists every day.
 */
const DailyChart = ({ days, t }) => {
  const [active, setActive] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const peak = Math.max(0, ...days.map((day) => Math.max(day.received, day.sent)));
  const { max, ticks } = niceScale(peak);
  const labelEvery = days.length > 14 ? 5 : 1;
  const activeDay = active === null ? null : days[active];

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800" aria-labelledby="rp-daily">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="rp-daily" className="text-sm font-medium text-[#16132B] dark:text-gray-50">{t('rpDailyTitle')}</h2>
        <div className="flex items-center gap-3">
          <LegendItem swatch={RECEIVED} label={t('rpReceived')} />
          <LegendItem swatch={SENT} label={t('rpSent')} />
        </div>
        <button
          type="button"
          onClick={() => setShowTable((on) => !on)}
          aria-expanded={showTable}
          className="ml-auto text-xs font-medium text-[#5B3BEA] hover:underline dark:text-[#B9A8FF]"
        >
          {showTable ? t('rpShowChart') : t('rpShowTable')}
        </button>
      </div>

      {showTable ? (
        <div className="mt-4 max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-xs text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              <tr>
                <th scope="col" className="py-2 text-left font-medium">{t('rpDate')}</th>
                <th scope="col" className="py-2 text-right font-medium">{t('rpReceived')}</th>
                <th scope="col" className="py-2 text-right font-medium">{t('rpSent')}</th>
                <th scope="col" className="py-2 text-right font-medium">{t('rpSlowShort')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 tabular-nums text-[#16132B] dark:divide-gray-700 dark:text-gray-100">
              {[...days].reverse().map((day) => (
                <tr key={day.date}>
                  <td className="py-1.5">{shortDate(day.date)}</td>
                  <td className="py-1.5 text-right">{day.received}</td>
                  <td className="py-1.5 text-right">{day.sent}</td>
                  <td className="py-1.5 text-right">{day.slow}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="mt-5 flex gap-2">
          <div className="relative h-48 w-8 flex-none text-right text-[11px] tabular-nums text-gray-400" aria-hidden="true">
            {ticks.map((tick) => (
              <span key={tick} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(tick / max) * 100}%` }}>
                {tick}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-48" onMouseLeave={() => setActive(null)}>
              {ticks.map((tick) => (
                <div
                  key={tick}
                  className={`absolute inset-x-0 border-t ${tick === 0 ? 'border-gray-300 dark:border-gray-600' : 'border-gray-100 dark:border-gray-700/70'}`}
                  style={{ bottom: `${(tick / max) * 100}%` }}
                  aria-hidden="true"
                />
              ))}
              <div className="absolute inset-0 flex">
                {days.map((day, index) => (
                  <button
                    key={day.date}
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    onBlur={() => setActive(null)}
                    aria-label={t('rpDayLabel', { date: shortDate(day.date), received: day.received, sent: day.sent })}
                    className={`flex h-full min-w-0 flex-1 justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-wa-green ${
                      active === index ? 'bg-gray-100/70 dark:bg-gray-700/40' : ''
                    }`}
                  >
                    <span className="flex h-full w-[70%] max-w-[32px] items-end gap-[2px]">
                      <span className={`min-w-0 flex-1 rounded-t ${RECEIVED}`} style={{ height: `${(day.received / max) * 100}%` }} />
                      <span className={`min-w-0 flex-1 rounded-t ${SENT}`} style={{ height: `${(day.sent / max) * 100}%` }} />
                    </span>
                  </button>
                ))}
              </div>
              {activeDay && (
                <div
                  role="status"
                  className="pointer-events-none absolute top-0 z-10 mx-2 w-36 rounded-xl border border-gray-100 bg-white px-3 py-2 text-xs shadow-lg dark:border-gray-700 dark:bg-gray-900"
                  style={active < days.length / 2
                    ? { left: `${((active + 1) / days.length) * 100}%` }
                    : { right: `${((days.length - active) / days.length) * 100}%` }}
                >
                  <p className="font-medium text-[#16132B] dark:text-gray-50">{shortDate(activeDay.date)}</p>
                  <p className="mt-1 flex items-center justify-between gap-2 text-gray-600 dark:text-gray-300">
                    <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-sm ${RECEIVED}`} />{t('rpReceived')}</span>
                    <span className="tabular-nums text-[#16132B] dark:text-gray-100">{activeDay.received}</span>
                  </p>
                  <p className="mt-0.5 flex items-center justify-between gap-2 text-gray-600 dark:text-gray-300">
                    <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-sm ${SENT}`} />{t('rpSent')}</span>
                    <span className="tabular-nums text-[#16132B] dark:text-gray-100">{activeDay.sent}</span>
                  </p>
                </div>
              )}
            </div>
            <div className="mt-1.5 flex text-[11px] text-gray-400" aria-hidden="true">
              {days.map((day, index) => (
                <span key={day.date} className="min-w-0 flex-1 text-center tabular-nums">
                  {index % labelEvery === 0 || index === days.length - 1 ? shortDate(day.date) : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default DailyChart;
