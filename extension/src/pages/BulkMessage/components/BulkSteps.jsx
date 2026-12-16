import React from 'react';
import { Check } from 'lucide-react';

/**
 * The three bulk-send steps. Each one can be opened at any time; a finished step shows a tick.
 * steps: [{ title, sub, complete }]
 */
const BulkSteps = ({ steps, current, onSelect, label }) => (
  <nav aria-label={label}>
    <ol className="grid grid-cols-3 gap-2">
      {steps.map((step, index) => {
        const n = index + 1;
        const active = n === current;
        return (
          <li key={step.title} className="min-w-0">
            <button
              type="button"
              onClick={() => onSelect(n)}
              aria-current={active ? 'step' : undefined}
              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]/40 ${
                active
                  ? 'border-[#B9A8FF] bg-white shadow-sm dark:border-[#7C63F7] dark:bg-gray-800'
                  : 'border-transparent hover:bg-white/70 dark:hover:bg-gray-800/60'
              }`}
            >
              <span
                className={`flex h-7 w-7 flex-none items-center justify-center rounded-full text-xs font-semibold ${
                  active
                    ? 'bg-[#5B3BEA] text-white'
                    : step.complete
                      ? 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
                      : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
                }`}
                aria-hidden="true"
              >
                {step.complete && !active ? <Check className="h-3.5 w-3.5" /> : n}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-[#16132B] dark:text-gray-100">{step.title}</span>
                <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{step.sub}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  </nav>
);

export default BulkSteps;
