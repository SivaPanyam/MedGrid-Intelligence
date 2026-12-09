import React from 'react';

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
 * wraps charts with an accessible figure/label plus a keyboard-expandable and
 * screen-reader-friendly tabular summary of the plotted data points.
 */
export const AccessibleChartWrapper: React.FC<AccessibleChartWrapperProps> = ({
  title,
  summary,
  columns,
  rows,
  children,
}) => {
  return (
    <figure className="w-full" aria-label={`${title}. ${summary}`}>
      <div role="img" aria-label={`${title}: ${summary}`}>
        {children}
      </div>
      <figcaption className="sr-only">{summary}</figcaption>
      <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
          View accessible data table ({rows.length} rows)
        </summary>
        <p className="mt-1.5 text-[11px] text-slate-600">{summary}</p>
        <div className="mt-2 max-h-48 overflow-auto">
          <table className="w-full border-collapse text-left text-[11px]">
            <caption className="sr-only">{title} data table</caption>
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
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
                    <td key={col.key} className="py-1 pr-3 font-mono text-slate-700">
                      {row[col.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
};
