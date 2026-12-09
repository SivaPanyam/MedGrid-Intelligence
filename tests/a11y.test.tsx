// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { AccessibleChartWrapper } from '../src/components/AccessibleChartWrapper';
import { AuditIntegrityPanel } from '../src/components/data-quality/AuditIntegrityPanel';
import { DataQualityOfflineView } from '../src/components/DataQualityOfflineView';
import { DemoWalkthroughBar } from '../src/components/DemoWalkthroughBar';
import { DistrictRoiView } from '../src/components/DistrictRoiView';
import { ExpiryTransfersView } from '../src/components/ExpiryTransfersView';
import { InventoryClinicalView } from '../src/components/InventoryClinicalView';
import { OverviewView } from '../src/components/OverviewView';
import { ProcurementView } from '../src/components/ProcurementView';
import { PWAInstallButton } from '../src/components/PWAInstallButton';
import { ShortageTimelineView } from '../src/components/ShortageTimelineView';
import { SidebarNav } from '../src/components/SidebarNav';
import { WhyApprovalDrawer } from '../src/components/WhyApprovalDrawer';
import { SEED_BATCHES } from '../src/data/seedBatches';
import {
  SEED_AUDIT_LOG,
  SEED_BUDGETS,
  SEED_CREDITS_LEDGER,
  SEED_FACILITIES,
  SEED_FEEDBACK_LOG,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../src/engine/supplyEngine';
import { DEFAULT_OVERRIDES, ROLES } from '../src/store/roles';

// Mock ResponsiveContainer in jsdom so Recharts renders without 0px ResizeObserver warnings
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 640, height: 240 }}>{children}</div>
    ),
  };
});

const SEED_ENGINE = runSupplyIntelligenceEngine({
  facilities: SEED_FACILITIES,
  medicines: SEED_MEDICINES,
  batches: SEED_BATCHES,
  routes: SEED_TRANSPORT_ROUTES,
  suppliers: SEED_SUPPLIERS,
  budgets: SEED_BUDGETS,
  overrides: DEFAULT_OVERRIDES,
  proposalStates: {},
  skipSensitivity: true,
});

const DRAWER_PROPOSAL = SEED_ENGINE.proposals[0];

afterEach(() => {
  cleanup();
});

describe('WCAG 2.2 AA Automated Accessibility Tests (axe-core across ALL views)', () => {
  it('SidebarNav and DemoWalkthroughBar have zero axe violations and expose aria-current', async () => {
    const { container } = render(
      <div>
        <SidebarNav
          activeView="overview"
          onSelectView={vi.fn()}
          activeRole={ROLES[0]}
          onChangeRole={vi.fn()}
          counts={{ top5: 5, expiryWatch: 2, procurement: 3, verifyCount: 1, escalated: 0 }}
          onResetSimulation={vi.fn()}
        />
        <DemoWalkthroughBar activeStep={1} onSelectStep={vi.fn()} onClose={vi.fn()} />
      </div>
    );
    expect(screen.getByRole('button', { name: /Action Center/i })).toHaveAttribute(
      'aria-current',
      'page'
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('OverviewView (full view) has zero axe violations and exposes aria-pressed toggles', async () => {
    const { container } = render(
      <main>
        <h1>Network Overview</h1>
        <OverviewView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          engine={SEED_ENGINE}
          onSelectProposal={vi.fn()}
          onInspectForecast={vi.fn()}
          highlightSection={null}
        />
      </main>
    );
    expect(container.querySelector('[aria-pressed="true"]')).toBeTruthy();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('ShortageTimelineView (full view) has zero axe violations and exposes aria-pressed & aria-expanded', async () => {
    const { container } = render(
      <main>
        <h1>Shortage &amp; Forecast</h1>
        <ShortageTimelineView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          engine={SEED_ENGINE}
          overrides={DEFAULT_OVERRIDES}
          selectedFacilityId="fac-a"
          selectedMedicineId="med-x"
          onChangeSelection={vi.fn()}
          onUpdateOverrides={vi.fn()}
          onSetCustomDemandMultiplier={vi.fn()}
          onSelectProposal={vi.fn()}
        />
      </main>
    );
    expect(container.querySelector('[aria-pressed]')).toBeTruthy();
    expect(container.querySelector('[aria-expanded]')).toBeTruthy();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('ExpiryTransfersView (full view) has zero axe violations', async () => {
    const { container } = render(
      <main>
        <h1>Expiry &amp; Transfers</h1>
        <ExpiryTransfersView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          engine={SEED_ENGINE}
          credits={SEED_CREDITS_LEDGER}
          onSelectProposal={vi.fn()}
          onDispatch={vi.fn()}
          onDispatchRouteManifest={vi.fn()}
          onConfirmReceipt={vi.fn()}
          onToggleShareable={vi.fn()}
          onExecuteExpiryAction={vi.fn()}
        />
      </main>
    );
    expect(container.querySelector('[aria-pressed]')).toBeTruthy();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('ProcurementView (full view) has zero axe violations', async () => {
    const { container } = render(
      <main>
        <h1>Procurement</h1>
        <ProcurementView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          suppliers={SEED_SUPPLIERS}
          budgets={SEED_BUDGETS}
          engine={SEED_ENGINE}
          overrides={DEFAULT_OVERRIDES}
          onToggleYOutbreak={vi.fn()}
          onSelectProposal={vi.fn()}
          onApprove={vi.fn()}
          onReceivePo={vi.fn()}
        />
      </main>
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('InventoryClinicalView (full view) has zero axe violations', async () => {
    const { container } = render(
      <main>
        <h1>Inventory &amp; Clinical</h1>
        <InventoryClinicalView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          batches={SEED_BATCHES}
          engine={SEED_ENGINE}
          slaHoursElapsed={0}
          onSetMedicineTier={vi.fn()}
          onUpdateSubstitutes={vi.fn()}
          onRecordDispensing={vi.fn()}
          onUpdateBatchHolds={vi.fn()}
          onSimulateSlaAdvance={vi.fn()}
          onSelectProposal={vi.fn()}
        />
      </main>
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('DataQualityOfflineView (full view) has zero axe violations', async () => {
    const { container } = render(
      <main>
        <h1>Data Quality &amp; Offline</h1>
        <DataQualityOfflineView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          batches={SEED_BATCHES}
          engine={SEED_ENGINE}
          feedback={SEED_FEEDBACK_LOG}
          auditLog={SEED_AUDIT_LOG}
          auditVerification={{
            valid: true,
            totalEntries: SEED_AUDIT_LOG.length,
            detail: 'SHA-256 chain intact.',
          }}
          offlineQueue={[]}
          offlineMode={false}
          browserOnline={true}
          onSetOfflineMode={vi.fn()}
          onVerifyCount={vi.fn()}
          onSubmitOfflineCount={vi.fn()}
          onSyncOfflineQueue={vi.fn()}
          onImportCsv={vi.fn()}
          onImportConsumption={vi.fn()}
          onImportFhir={vi.fn()}
          onVerifyAuditChain={vi.fn()}
          onSelectProposal={vi.fn()}
        />
      </main>
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('DistrictRoiView (full view) has zero axe violations', async () => {
    const { container } = render(
      <main>
        <h1>District ROI &amp; Governance</h1>
        <DistrictRoiView
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          engine={SEED_ENGINE}
          credits={SEED_CREDITS_LEDGER}
          feedback={SEED_FEEDBACK_LOG}
          overrides={DEFAULT_OVERRIDES}
          extraRealizedSavingsInr={15000}
        />
      </main>
    );
    expect(container.querySelector('[aria-pressed="true"]')).toBeTruthy();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('WhyApprovalDrawer, AccessibleChartWrapper, AuditIntegrityPanel, and PWAInstallButton have zero axe violations', async () => {
    const { container } = render(
      <div>
        <PWAInstallButton />
        <AccessibleChartWrapper
          title="30-Day Depletion Forecast"
          summary="Expected stock drops from 40 units to 0 over 15 days."
          columns={[
            { header: 'Day', key: 'day' },
            { header: 'Expected Units', key: 'expected' },
          ]}
          rows={[
            { day: 'D+0', expected: 40 },
            { day: 'D+5', expected: 26 },
          ]}
        >
          <svg aria-hidden="true" width="200" height="80" />
        </AccessibleChartWrapper>
        <AuditIntegrityPanel
          auditLog={SEED_AUDIT_LOG}
          auditVerification={{
            valid: true,
            totalEntries: SEED_AUDIT_LOG.length,
            detail: 'SHA-256 chain intact.',
          }}
          onVerifyAuditChain={vi.fn()}
        />
        <WhyApprovalDrawer
          proposal={DRAWER_PROPOSAL}
          facilities={SEED_FACILITIES}
          medicines={SEED_MEDICINES}
          roleLabel="Donor Facility Manager"
          medicineXTier={1}
          onSetMedicineXTier={vi.fn()}
          onClose={vi.fn()}
          onAcknowledge={vi.fn()}
          onApprove={vi.fn()}
          onDispatch={vi.fn()}
          onConfirmReceipt={vi.fn()}
          onRejectOrFlag={vi.fn()}
          onVerifyCount={vi.fn()}
        />
      </div>
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
