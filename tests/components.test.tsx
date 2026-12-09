// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibleChartWrapper } from '../src/components/AccessibleChartWrapper';
import { WhyApprovalDrawer } from '../src/components/WhyApprovalDrawer';
import { SEED_FACILITIES, SEED_MEDICINES } from '../src/data/seedNetwork';
import type { ProposalItem } from '../src/types/supply';

vi.mock('../src/services/aiService', () => ({
  fetchWhyBriefing: vi.fn().mockResolvedValue({
    briefing: {
      headline: 'Approve 20-unit transfer for Insulin Glargine',
      clinicalSummary: 'District General Hospital has 2.7 days cover left.',
      actionRationale: 'Transferring 20 units resolves critical deficit.',
      donorAssurance: 'Donor retains safe cover buffer.',
      noActionConsequence: 'Risk of Tier 1 stockout within 3 days.',
      decisionChecklist: ['Verify cold-chain container'],
      source: 'AI-written',
      model: 'gemini-3-flash-preview',
    },
  }),
}));

const SAMPLE_PROPOSAL: ProposalItem = {
  id: 'xfer-fac-b-to-fac-a-med-x',
  type: 'transfer',
  medicineId: 'med-x',
  targetFacilityId: 'fac-a',
  donorFacilityId: 'fac-b',
  tier: 1,
  title: 'Transfer 20 units Insulin Glargine (Med X)',
  subtitle: 'Mandya Taluk Hospital → District General Hospital · Cold-chain shuttle',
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
  whySummary: 'Facility A is at 2.7d cover while Facility B holds 19.7d expiring surplus.',
  whoAffected: 'ICU and Diabetes Clinic at District General Hospital',
  recommendedActionText:
    'Transfer 20 vials from Mandya Taluk Hospital via today 14:00 cold-chain van.',
  dataConfidencePct: 96,
  forecastConfidenceLabel: 'High (80% PI tight)',
  noActionOutcome: 'Stockout projected by Day 3 without replenishment.',
  reasonCodes: ['TIER_1_CRITICAL', 'FEFO_EXPIRY_RESCUE', 'DONOR_SAFETY_LOCK_PASS'],
  constraints: [
    {
      label: 'Donor Safety Lock',
      passed: true,
      detail: 'Post-transfer cover 13.0d >= 4.0d floor.',
    },
    { label: 'Cold-Chain Route', passed: true, detail: 'Insulated 2–8°C carrier available.' },
  ],
  donorPreview: {
    donorFacilityId: 'fac-b',
    donorName: 'Mandya Taluk Hospital',
    beforeUnits: 60,
    afterUnits: 40,
    beforeDaysOfCover: 19.7,
    afterDaysOfCover: 13.1,
    targetUnits: 52,
    targetDays: 17,
    meetsTargetCover: false,
    safetyStockUnits: 9,
    safetyStockDays: 3,
    transitDemandUnits: 3,
    hardLockMinUnits: 12,
    spikeDemandDaily: 4.5,
    afterCoverUnderSpikeDays: 8.8,
    safetyLockPassed: true,
    creditsEarned: 24,
    expiryWasteAvoidedUnits: 20,
  },
};

afterEach(() => {
  cleanup();
});

describe('React Component Interaction Tests', () => {
  it('renders WhyApprovalDrawer and invokes onApprove when Approve button is clicked', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn();
    const onClose = vi.fn();

    render(
      <WhyApprovalDrawer
        proposal={SAMPLE_PROPOSAL}
        facilities={SEED_FACILITIES}
        medicines={SEED_MEDICINES}
        roleLabel="Donor Facility Manager"
        medicineXTier={1}
        onSetMedicineXTier={vi.fn()}
        onClose={onClose}
        onAcknowledge={vi.fn()}
        onApprove={onApprove}
        onDispatch={vi.fn()}
        onConfirmReceipt={vi.fn()}
        onRejectOrFlag={vi.fn()}
        onVerifyCount={vi.fn()}
      />
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Transfer 20 units Insulin Glargine/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Fast-Track Approve/i }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove).toHaveBeenCalledWith(SAMPLE_PROPOSAL, 20, true);
  });

  it('opens Decline reason-code form and submits structured rejection feedback', async () => {
    const user = userEvent.setup();
    const onRejectOrFlag = vi.fn();

    render(
      <WhyApprovalDrawer
        proposal={SAMPLE_PROPOSAL}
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
        onRejectOrFlag={onRejectOrFlag}
        onVerifyCount={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Decline' }));
    const noteInput = screen.getByLabelText(/Optional Operator Note/i);
    await user.type(noteInput, 'Cold-chain vehicle delayed until tomorrow');
    await user.click(screen.getByRole('button', { name: /Confirm & Record Feedback/i }));

    expect(onRejectOrFlag).toHaveBeenCalledTimes(1);
    expect(onRejectOrFlag.mock.calls[0][1]).toBe('rejected');
    expect(onRejectOrFlag.mock.calls[0][3]).toBe('Cold-chain vehicle delayed until tomorrow');
  });

  it('closes WhyApprovalDrawer on Escape and renders verified AI briefing badge', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <WhyApprovalDrawer
        proposal={SAMPLE_PROPOSAL}
        facilities={SEED_FACILITIES}
        medicines={SEED_MEDICINES}
        roleLabel="Donor Facility Manager"
        medicineXTier={1}
        onSetMedicineXTier={vi.fn()}
        onClose={onClose}
        onAcknowledge={vi.fn()}
        onApprove={vi.fn()}
        onDispatch={vi.fn()}
        onConfirmReceipt={vi.fn()}
        onRejectOrFlag={vi.fn()}
        onVerifyCount={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await waitFor(() => {
      expect(screen.getByText(/AI-written \(Verified\)/i)).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders AccessibleChartWrapper with role="img" label and accessible tabular rows', () => {
    render(
      <AccessibleChartWrapper
        title="Annual Cost Leakage"
        summary="Estimated ₹15.5L annual savings."
        columns={[
          { header: 'Category', key: 'category' },
          { header: 'Baseline', key: 'baseline' },
        ]}
        rows={[
          { category: 'Expiry Wastage', baseline: '20.0' },
          { category: 'Emergency Premium', baseline: '5.0' },
        ]}
      >
        <div data-testid="chart-svg-placeholder">Chart Canvas</div>
      </AccessibleChartWrapper>
    );

    expect(screen.getByRole('figure')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Annual Cost Leakage/i })).toBeInTheDocument();
    expect(screen.getByText(/View accessible data table \(2 rows\)/i)).toBeInTheDocument();
    expect(screen.getByText('Expiry Wastage')).toBeInTheDocument();
  });
});
