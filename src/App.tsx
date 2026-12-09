/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useMemo, useState } from 'react';
import { Menu, PlayCircle, X } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import {
  DEMO_SCRIPT_STEPS,
  DemoWalkthroughBar,
  type DemoStep,
} from './components/DemoWalkthroughBar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SidebarNav } from './components/SidebarNav';
import { WhyApprovalDrawer } from './components/WhyApprovalDrawer';
import { ROLES, useSupplyStore, type NavViewId } from './hooks/useSupplyStore';
import type { RoleId } from './types/supply';

// Code-split views so the initial main JS chunk stays compact (<500 kB)
const OverviewView = lazy(() =>
  import('./components/OverviewView').then((m) => ({ default: m.OverviewView }))
);
const ShortageTimelineView = lazy(() =>
  import('./components/ShortageTimelineView').then((m) => ({ default: m.ShortageTimelineView }))
);
const ExpiryTransfersView = lazy(() =>
  import('./components/ExpiryTransfersView').then((m) => ({ default: m.ExpiryTransfersView }))
);
const ProcurementView = lazy(() =>
  import('./components/ProcurementView').then((m) => ({ default: m.ProcurementView }))
);
const InventoryClinicalView = lazy(() =>
  import('./components/InventoryClinicalView').then((m) => ({ default: m.InventoryClinicalView }))
);
const DataQualityOfflineView = lazy(() =>
  import('./components/DataQualityOfflineView').then((m) => ({
    default: m.DataQualityOfflineView,
  }))
);
const DistrictRoiView = lazy(() =>
  import('./components/DistrictRoiView').then((m) => ({ default: m.DistrictRoiView }))
);

const VIEW_BREADCRUMBS: Record<NavViewId, string> = {
  overview: 'Action Center · Top-5 & Network Heatmap',
  timeline: 'Shortage Timeline & What-If Simulator',
  expiry_transfers: 'FEFO Expiry Watchlist, Transfers & Credits',
  procurement: 'Consolidated Residual Procurement',
  inventory_clinical: 'Clinical Governance, Tiers & Batches',
  data_quality: 'Data Quality, Rural Offline & Audit',
  district_roi: 'District Benchmarking, ₹ ROI & Reports',
};

function ViewFallback() {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
      Loading clinical supply module…
    </div>
  );
}

function MedGridWorkspace() {
  const store = useSupplyStore();
  const [activeView, setActiveView] = useState<NavViewId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [timelineFacilityId, setTimelineFacilityId] = useState<string>('fac-a');
  const [timelineMedicineId, setTimelineMedicineId] = useState<string>('med-x');

  const [showDemoGuide, setShowDemoGuide] = useState<boolean>(false);
  const [demoStep, setDemoStep] = useState<number>(1);
  const [highlightSection, setHighlightSection] = useState<'heatmap' | 'top5' | null>(null);

  const selectedProposal = useMemo(() => {
    if (!selectedProposalId) return null;
    return store.engine.proposals.find((p) => p.id === selectedProposalId) || null;
  }, [selectedProposalId, store.engine.proposals]);

  const navCounts = useMemo(
    () => ({
      top5: store.engine.top5Actions.length,
      expiryWatch: store.engine.expiryWatchlist.length,
      procurement: store.engine.proposals.filter(
        (p) => p.type === 'procurement' && (p.status === 'proposed' || p.status === 'acknowledged')
      ).length,
      verifyCount: store.engine.proposals.filter(
        (p) => p.type === 'verify_count' && p.status === 'proposed'
      ).length,
      escalated: store.engine.proposals.filter((p) => p.slaEscalated).length,
    }),
    [store.engine]
  );

  const handleRoleChange = (roleId: RoleId) => {
    store.setActiveRoleId(roleId);
    const def = ROLES.find((r) => r.id === roleId);
    if (def) {
      setActiveView(def.defaultNav);
      store.showToast(`Switched perspective to ${def.label} (${def.actorName}).`, 'teal');
    }
    setMobileMenuOpen(false);
  };

  const handleDemoStepSelect = (step: DemoStep) => {
    setDemoStep(step.step);
    setActiveView(step.targetView);
    setHighlightSection(null);

    if (step.actionType === 'focus_heatmap') {
      setHighlightSection('heatmap');
      setSelectedProposalId(null);
    } else if (step.actionType === 'focus_top5') {
      setHighlightSection('top5');
      setSelectedProposalId(null);
    } else if (step.actionType === 'open_med_x_timeline') {
      setTimelineFacilityId('fac-a');
      setTimelineMedicineId('med-x');
      setSelectedProposalId(null);
    } else if (step.actionType === 'open_med_x_why') {
      const medXTransfer = store.engine.proposals.find(
        (p) => p.medicineId === 'med-x' && p.targetFacilityId === 'fac-a'
      );
      if (medXTransfer) setSelectedProposalId(medXTransfer.id);
    } else if (step.actionType === 'trigger_y_outbreak') {
      store.updateOverrides({ medicineYOutbreak: true });
      setTimelineFacilityId('fac-b');
      setTimelineMedicineId('med-y');
      setSelectedProposalId(null);
      store.showToast(
        'Medicine Y Outbreak active (Facility A → 4.0/day). Consolidated MOQ procurement & clinician substitute alert triggered.',
        'amber'
      );
    } else if (step.actionType === 'open_roi') {
      setSelectedProposalId(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-teal-700 focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <div className="hidden lg:flex">
        <SidebarNav
          activeView={activeView}
          onSelectView={(v) => {
            setActiveView(v);
            setHighlightSection(null);
          }}
          activeRole={store.activeRole}
          onChangeRole={handleRoleChange}
          counts={navCounts}
          onResetSimulation={store.resetSimulation}
        />
      </div>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="relative flex w-64 max-w-full flex-col bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-4 rounded p-1.5 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <SidebarNav
              activeView={activeView}
              onSelectView={(v) => {
                setActiveView(v);
                setMobileMenuOpen(false);
              }}
              activeRole={store.activeRole}
              onChangeRole={handleRoleChange}
              counts={navCounts}
              onResetSimulation={() => {
                store.resetSimulation();
                setMobileMenuOpen(false);
              }}
            />
          </div>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 bg-slate-900/30"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-600 whitespace-nowrap">
                Mysuru–Mandya District Network
              </span>
              <span className="hidden sm:inline text-slate-400" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {VIEW_BREADCRUMBS[activeView]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              aria-pressed={showDemoGuide}
              aria-expanded={showDemoGuide}
              onClick={() => {
                if (!showDemoGuide) {
                  setShowDemoGuide(true);
                  handleDemoStepSelect(DEMO_SCRIPT_STEPS[0]);
                } else {
                  setShowDemoGuide(false);
                  setHighlightSection(null);
                }
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 py-2 text-xs font-medium transition-colors ${
                showDemoGuide
                  ? 'border border-teal-700 bg-teal-50 text-teal-900'
                  : 'bg-teal-700 text-white hover:bg-teal-800'
              }`}
            >
              <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {showDemoGuide ? 'Hide Demo Guide' : '5-Min Demo Guide'}
            </button>
          </div>
        </header>

        {showDemoGuide && (
          <DemoWalkthroughBar
            activeStep={demoStep}
            onSelectStep={handleDemoStepSelect}
            onClose={() => {
              setShowDemoGuide(false);
              setHighlightSection(null);
            }}
          />
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 focus:outline-none"
        >
          <Suspense fallback={<ViewFallback />}>
            {activeView === 'overview' && (
              <OverviewView
                facilities={store.facilities}
                medicines={store.medicines}
                engine={store.engine}
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
                onInspectForecast={(facId, medId) => {
                  setTimelineFacilityId(facId);
                  setTimelineMedicineId(medId);
                  setActiveView('timeline');
                }}
                highlightSection={highlightSection}
              />
            )}

            {activeView === 'timeline' && (
              <ShortageTimelineView
                facilities={store.facilities}
                medicines={store.medicines}
                engine={store.engine}
                overrides={store.overrides}
                selectedFacilityId={timelineFacilityId}
                selectedMedicineId={timelineMedicineId}
                onChangeSelection={(facId, medId) => {
                  setTimelineFacilityId(facId);
                  setTimelineMedicineId(medId);
                }}
                onUpdateOverrides={store.updateOverrides}
                onSetCustomDemandMultiplier={store.setCustomDemandMultiplier}
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
              />
            )}

            {activeView === 'expiry_transfers' && (
              <ExpiryTransfersView
                facilities={store.facilities}
                medicines={store.medicines}
                engine={store.engine}
                credits={store.credits}
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
                onDispatch={store.dispatchTransfer}
                onDispatchRouteManifest={store.dispatchRouteManifest}
                onConfirmReceipt={store.confirmReceipt}
                onToggleShareable={store.toggleMedicineShareable}
                onExecuteExpiryAction={store.executeExpiryAction}
              />
            )}

            {activeView === 'procurement' && (
              <ProcurementView
                facilities={store.facilities}
                medicines={store.medicines}
                suppliers={store.suppliers}
                budgets={store.budgets}
                engine={store.engine}
                overrides={store.overrides}
                onToggleYOutbreak={() =>
                  store.updateOverrides({ medicineYOutbreak: !store.overrides.medicineYOutbreak })
                }
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
                onApprove={(p, qty) => store.approveProposal(p, qty, false)}
                onReceivePo={store.receiveProcurementOrder}
              />
            )}

            {activeView === 'inventory_clinical' && (
              <InventoryClinicalView
                facilities={store.facilities}
                medicines={store.medicines}
                batches={store.batches}
                engine={store.engine}
                slaHoursElapsed={store.overrides.slaHoursElapsed}
                onSetMedicineTier={store.setMedicineTier}
                onUpdateSubstitutes={store.updateMedicineSubstitutes}
                onRecordDispensing={store.recordDispensing}
                onUpdateBatchHolds={store.updateBatchQuarantineReserve}
                onSimulateSlaAdvance={store.simulateSlaAdvance}
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
              />
            )}

            {activeView === 'data_quality' && (
              <DataQualityOfflineView
                facilities={store.facilities}
                medicines={store.medicines}
                batches={store.batches}
                engine={store.engine}
                feedback={store.feedback}
                auditLog={store.auditLog}
                auditVerification={store.auditVerification}
                offlineQueue={store.offlineQueue}
                offlineMode={store.offlineMode}
                browserOnline={store.browserOnline}
                onSetOfflineMode={store.setOfflineMode}
                onVerifyCount={store.verifyPhysicalCount}
                onSubmitOfflineCount={store.submitOfflineCount}
                onSyncOfflineQueue={store.syncOfflineQueue}
                onImportCsv={store.importCsvBatches}
                onImportConsumption={store.importValidatedConsumption}
                onImportFhir={store.importFhirInventoryReport}
                onVerifyAuditChain={store.verifyAuditChain}
                onSelectProposal={(p) => setSelectedProposalId(p.id)}
              />
            )}

            {activeView === 'district_roi' && (
              <DistrictRoiView
                facilities={store.facilities}
                medicines={store.medicines}
                engine={store.engine}
                credits={store.credits}
                feedback={store.feedback}
                overrides={store.overrides}
                extraRealizedSavingsInr={store.extraRealizedSavingsInr}
              />
            )}
          </Suspense>
        </main>
      </div>

      <WhyApprovalDrawer
        proposal={selectedProposal}
        facilities={store.facilities}
        medicines={store.medicines}
        roleLabel={store.activeRole.label}
        overrides={store.overrides}
        medicineXTier={store.overrides.medicineXTier}
        onSetMedicineXTier={store.setMedicineXTier}
        onClose={() => setSelectedProposalId(null)}
        onAcknowledge={store.acknowledgeProposal}
        onApprove={store.approveProposal}
        onDispatch={store.dispatchTransfer}
        onConfirmReceipt={store.confirmReceipt}
        onRejectOrFlag={store.rejectOrFlagProposal}
        onVerifyCount={store.verifyPhysicalCount}
      />

      {store.toast && (
        <div
          role={store.toast.tone === 'crimson' ? 'alert' : 'status'}
          aria-live={store.toast.tone === 'crimson' ? 'assertive' : 'polite'}
          aria-atomic="true"
          className={`no-print fixed bottom-5 right-5 z-50 max-w-md rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
            store.toast.tone === 'amber'
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : store.toast.tone === 'crimson'
                ? 'border-red-300 bg-red-50 text-red-950'
                : 'border-teal-300 bg-white text-slate-900'
          }`}
        >
          {store.toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <MedGridWorkspace />
      </ErrorBoundary>
    </MotionConfig>
  );
}
