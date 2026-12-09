import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  ClipboardCheck,
  LayoutDashboard,
  RotateCcw,
  ShoppingCart,
  Stethoscope,
  UserCircle2,
} from 'lucide-react';
import { ROLES, type NavViewId, type RoleDefinition } from '../hooks/useSupplyStore';
import type { RoleId } from '../types/supply';

interface SidebarNavProps {
  activeView: NavViewId;
  onSelectView: (view: NavViewId) => void;
  activeRole: RoleDefinition;
  onChangeRole: (roleId: RoleId) => void;
  counts: {
    top5: number;
    expiryWatch: number;
    procurement: number;
    verifyCount: number;
    escalated?: number;
  };
  onResetSimulation: () => void;
}

const NAV_ITEMS: Array<{
  id: NavViewId;
  label: string;
  icon: typeof LayoutDashboard;
  countKey?: keyof SidebarNavProps['counts'];
}> = [
  { id: 'overview', label: 'Action Center', icon: LayoutDashboard, countKey: 'top5' },
  { id: 'timeline', label: 'Shortage & What-If', icon: Activity },
  {
    id: 'expiry_transfers',
    label: 'Expiry & Transfers',
    icon: ArrowLeftRight,
    countKey: 'expiryWatch',
  },
  { id: 'procurement', label: 'Procurement Queue', icon: ShoppingCart, countKey: 'procurement' },
  {
    id: 'inventory_clinical',
    label: 'Clinical & Batches',
    icon: Stethoscope,
    countKey: 'escalated',
  },
  {
    id: 'data_quality',
    label: 'Data Quality & Offline',
    icon: ClipboardCheck,
    countKey: 'verifyCount',
  },
  { id: 'district_roi', label: 'District ROI & Reports', icon: BarChart3 },
];

export function SidebarNav({
  activeView,
  onSelectView,
  activeRole,
  onChangeRole,
  counts,
  onResetSimulation,
}: SidebarNavProps) {
  return (
    <aside className="no-print flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div className="flex h-16 items-center border-b border-slate-200 px-5">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          MedGrid Intelligence
        </span>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary workspace navigation">
        <p className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-600">Operations</p>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          const badgeCount = item.countKey ? (counts[item.countKey] ?? 0) : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-teal-50 text-teal-900'
                  : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-teal-700' : 'text-slate-500'}`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {badgeCount > 0 && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    isActive ? 'font-semibold text-teal-800' : 'text-slate-600'
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Workspace Persona Role Switcher */}
      <div className="border-t border-slate-200 p-4 space-y-3">
        <div>
          <label
            htmlFor="role-switcher"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600"
          >
            <UserCircle2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Active Role Perspective
          </label>
          <select
            id="role-switcher"
            value={activeRole.id}
            onChange={(e) => onChangeRole(e.target.value as RoleId)}
            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
          >
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            <span className="font-medium text-slate-700">{activeRole.actorName}</span>
            {' · '}
            {activeRole.focusSummary}
          </p>
        </div>

        <button
          onClick={onResetSimulation}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Seeded Scenario
        </button>
      </div>
    </aside>
  );
}
