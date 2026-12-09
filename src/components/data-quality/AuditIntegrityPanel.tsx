import { CheckCircle2, Download, Shield } from 'lucide-react';
import type { AuditVerifyResult } from '../../services/apiClient';
import type { AuditLogEntry } from '../../types/supply';
import { downloadCsv } from '../../utils/format';

interface AuditIntegrityPanelProps {
  auditLog: AuditLogEntry[];
  auditVerification?: AuditVerifyResult | null;
  onVerifyAuditChain?: () => void;
}

export function AuditIntegrityPanel({
  auditLog,
  auditVerification,
  onVerifyAuditChain,
}: AuditIntegrityPanelProps) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Shield className="h-4 w-4 text-teal-700" />
            Immutable Compliance &amp; Decision Audit Log
          </h3>
          <p className="text-xs text-slate-500">
            Privacy-by-design: stores inventory and aggregate dispensing counts only — zero patient
            identifiers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onVerifyAuditChain && (
            <button
              type="button"
              onClick={onVerifyAuditChain}
              className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Verify SHA-256 Chain
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                'medgrid_audit_log.csv',
                ['Timestamp', 'Actor', 'Role', 'Action', 'Entity', 'Detail', 'RowHash'],
                auditLog.map((a) => [
                  a.timestamp,
                  a.actor,
                  a.role,
                  a.action,
                  a.entityRef,
                  a.detail,
                  a.rowHash || '',
                ])
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export Audit CSV
          </button>
        </div>
      </div>

      {auditVerification && (
        <div
          role="status"
          aria-live="polite"
          className={`border-b px-5 py-2.5 text-xs font-medium ${
            auditVerification.valid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {auditVerification.detail}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th scope="col" className="px-4 py-2.5 font-medium">
                Timestamp
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Actor &amp; Role
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Action
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Entity
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Trace Detail
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {auditLog.map((entry) => (
              <tr key={entry.id} className="hover:bg-slate-50/60">
                <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                  {entry.timestamp}
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <span className="font-medium text-slate-900">{entry.actor}</span>
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-500">{entry.role}</span>
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-teal-800 whitespace-nowrap">
                  {entry.action}
                </td>
                <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                  {entry.entityRef}
                </td>
                <td className="px-4 py-2.5 text-slate-600">{entry.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
