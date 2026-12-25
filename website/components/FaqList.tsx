import {Plus} from 'lucide-react';

export default function FaqList({items}: {items: Array<{question: string; answer: string}>}) {
  return (
    <div className="space-y-3">
      {items.map(({question, answer}) => (
        <details key={question} className="wa-details rounded-[1.25rem] border border-line bg-white px-5 shadow-tile sm:px-6">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[1.0625rem] font-semibold">
            {question}
            <span className="wa-chevron flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-paper text-grape-700">
              <Plus className="h-4 w-4" aria-hidden="true" />
            </span>
          </summary>
          <p className="wa-detail-content pb-5 pr-12 text-ink-soft">{answer}</p>
        </details>
      ))}
    </div>
  );
}
