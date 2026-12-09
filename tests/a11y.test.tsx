// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { AccessibleChartWrapper } from '../src/components/AccessibleChartWrapper';
import { AuditIntegrityPanel } from '../src/components/data-quality/AuditIntegrityPanel';
import { PWAInstallButton } from '../src/components/PWAInstallButton';
import { WhyApprovalDrawer } from '../src/components/WhyApprovalDrawer';
import { SEED_AUDIT_LOG, SEED_FACILITIES, SEED_MEDICINES } from '../src/data/seedNetwork';
import type { ProposalItem } from '../src/types/supply';

const DRAWER_PROPOSAL: ProposalItem = {
  id: 'xfer-fac-b-to-fac-a-med-x',
  type: 'transfer',
  medicineId: 'med-x',
  targetFacilityId: 'fac-a',
  donorFacilityId: 'fac-b',
  tier: 1,
  title: 'Transfer 20 units Insulin Glargine (Med X)',
  subtitle: 'Mandya Taluk Hospital → District General Hospital',
  quantity: 20,
  priorityScore: 96,
  status: 'proposed',
  slaHours: 4,
  slaRemainingHours: 4,
  slaLabel: '4h Fast Track',
  slaEscalated: false,
  fastTrackEligible: true,
  approverName: 'Rajeshwar Gowda',
  approverRole: 'Donor Facility Manager',
  savingsInr: 4400,
  whySummary: 'Critical cover deficit matched with expiring surplus.',
  whoAffected: 'Diabetes Clinic at Facility A',
  recommendedActionText: 'Transfer 20 vials via afternoon cold-chain shuttle.',
  dataConfidencePct: 96,
  forecastConfidenceLabel: 'High',
  noActionOutcome: 'Stockout projected in 3 days.',
  reasonCodes: ['TIER_1_CRITICAL', 'FEFO_EXPIRY_RESCUE'],
  constraints: [
    { label: 'Donor Safety Lock', passed: true, detail: 'Protected above safety floor.' },
  ],
};

afterEach(() => {
  cleanup();
});

describe('WCAG 2.2 AA Automated Accessibility Tests (axe-core)', () => {
  it('WhyApprovalDrawer has zero axe accessibility violations', async () => {
    const { container } = render(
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
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('AccessibleChartWrapper has zero axe accessibility violations', async () => {
    const { container } = render(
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
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('AuditIntegrityPanel and PWAInstallButton have zero axe accessibility violations', async () => {
    const { container } = render(
      <div>
        <PWAInstallButton />
        <AuditIntegrityPanel
          auditLog={SEED_AUDIT_LOG}
          auditVerification={{
            valid: true,
            totalEntries: SEED_AUDIT_LOG.length,
            detail: 'SHA-256 chain intact.',
          }}
          onVerifyAuditChain={vi.fn()}
        />
      </div>
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
