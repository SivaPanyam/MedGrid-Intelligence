import React, { useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface AccessibleChartColumn {
  header: string;
  key: string;
}

interface AccessibleChartWrapperProps {
  title: string;
  summary: string;
  columns: AccessibleChartColumn[];
  rows: Array<Record<string, string | number | undefined>>;
  children: React.ReactNode;
}

/**
 * Provides WCAG 2.2 AA non-text content alternatives for data visualisations:
 * wraps charts with an accessible figure/label plus an explicit aria-expanded
 * keyboard-accessible toggle revealing a semantic data table.
 */
export const AccessibleChartWrapper: React.FC<AccessibleChartWrapperProps> = ({
  title,
  summary,
  columns,
  rows,
  children,
}) => {
  const [expanded, setExpanded] = useState(false);
  const tableId = useId();

  return (
    <figure className="w-full" aria-label={`${title}. ${summary}`}>
      <div role="img" aria-label={`${title}: ${summary}`}>
        {children}
      </div>
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-700">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-controls={tableId}
          className="flex w-full items-center gap-1.5 text-left font-medium text-slate-700 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>View accessible data table ({rows.length} rows)</span>
        </button>
        {expanded && (
          <div id={tableId} className="mt-2">
            <p className="text-[11px] text-slate-600">{summary}</p>
            <div className="mt-2 max-h-48 overflow-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <caption className="sr-only">{title} data table</caption>
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    {columns.map((col) => (
                      <th key={col.key} scope="col" className="py-1 pr-3 font-semibold">
                        {col.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row, idx) => (
                    <tr key={idx}>
                      {columns.map((col) => (
                        <td key={col.key} className="py-1 pr-3 font-mono text-slate-800">
                          {row[col.key] ?? '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </figure>
  );
};
