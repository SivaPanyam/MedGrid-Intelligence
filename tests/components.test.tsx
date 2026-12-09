// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibleChartWrapper } from '../src/components/AccessibleChartWrapper';
import {
  computeRoiFromBaseline,
  DEFAULT_THREE_MONTH_BASELINE,
  RoiBaselineTemplate,
} from '../src/components/roi/RoiBaselineTemplate';
import { SidebarNav } from '../src/components/SidebarNav';
import { WhyApprovalDrawer } from '../src/components/WhyApprovalDrawer';
import { SEED_FACILITIES, SEED_MEDICINES } from '../src/data/seedNetwork';
import { ROLES } from '../src/store/roles';
import type { ProposalItem } from '../src/types/supply';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 640, height: 240 }}>{children}</div>
    ),
  };
});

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
      model: 'gemini-2.5-flash',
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

    const declineBtn = screen.getByRole('button', { name: 'Decline' });
    expect(declineBtn).toHaveAttribute('aria-expanded', 'false');
    await user.click(declineBtn);
    expect(declineBtn).toHaveAttribute('aria-expanded', 'true');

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

  it('renders AccessibleChartWrapper with role="img", aria-expanded toggle, and tabular rows', async () => {
    const user = userEvent.setup();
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

    const toggle = screen.getByRole('button', {
      name: /View accessible data table \(2 rows\)/i,
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Expiry Wastage')).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Expiry Wastage')).toBeInTheDocument();
  });

  it('marks active navigation item with aria-current="page" in SidebarNav', async () => {
    const user = userEvent.setup();
    const onSelectView = vi.fn();

    render(
      <SidebarNav
        activeView="timeline"
        onSelectView={onSelectView}
        activeRole={ROLES[0]}
        onChangeRole={vi.fn()}
        counts={{ top5: 5, expiryWatch: 2, procurement: 3, verifyCount: 1, escalated: 1 }}
        onResetSimulation={vi.fn()}
      />
    );

    const activeBtn = screen.getByRole('button', { name: /Shortage & What-If/i });
    expect(activeBtn).toHaveAttribute('aria-current', 'page');

    const overviewBtn = screen.getByRole('button', { name: /Action Center/i });
    expect(overviewBtn).not.toHaveAttribute('aria-current');
    await user.click(overviewBtn);
    expect(onSelectView).toHaveBeenCalledWith('overview');
  });

  it('supports 3-month pre-pilot baseline ROI calculation, CSV template export, and illustrative slider mode', async () => {
    const user = userEvent.setup();
    const onChangeMode = vi.fn();
    const onUpdateMonth = vi.fn();
    const onChangeSpendSlider = vi.fn();
    const onChangeExpirySlider = vi.fn();
    const roi = computeRoiFromBaseline(DEFAULT_THREE_MONTH_BASELINE);

    const createObjectURLSpy = vi.fn().mockReturnValue('blob:mock');
    const revokeObjectURLSpy = vi.fn();
    globalThis.URL.createObjectURL = createObjectURLSpy;
    globalThis.URL.revokeObjectURL = revokeObjectURLSpy;

    const { rerender } = render(
      <RoiBaselineTemplate
        baseline={DEFAULT_THREE_MONTH_BASELINE}
        roi={roi}
        sliderSpendCr={5}
        sliderExpiryPct={4}
        onChangeMode={onChangeMode}
        onUpdateMonth={onUpdateMonth}
        onChangeSpendSlider={onChangeSpendSlider}
        onChangeExpirySlider={onChangeExpirySlider}
      />
    );

    const baselineBtn = screen.getByRole('button', { name: /3-Month Baseline/i });
    const illustrativeBtn = screen.getByRole('button', { name: /Illustrative Model/i });
    expect(baselineBtn).toHaveAttribute('aria-pressed', 'true');
    expect(illustrativeBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.change(screen.getByLabelText(/Month -3 expiry write-off in INR/i), {
      target: { value: '200000' },
    });
    expect(onUpdateMonth).toHaveBeenCalledWith(0, 'expiryWriteoffInr', 200000);

    fireEvent.change(screen.getByLabelText(/Month -3 emergency spend in INR/i), {
      target: { value: '450000' },
    });
    expect(onUpdateMonth).toHaveBeenCalledWith(0, 'emergencySpendInr', 450000);

    fireEvent.change(screen.getByLabelText(/Month -3 stockout days/i), {
      target: { value: '18' },
    });
    expect(onUpdateMonth).toHaveBeenCalledWith(0, 'stockoutDays', 18);

    await user.click(screen.getByRole('button', { name: /Baseline CSV Template/i }));
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);

    await user.click(illustrativeBtn);
    expect(onChangeMode).toHaveBeenCalledWith('illustrative');

    const illustrativeInput = {
      ...DEFAULT_THREE_MONTH_BASELINE,
      mode: 'illustrative' as const,
    };
    const illustrativeRoi = computeRoiFromBaseline(illustrativeInput);
    expect(illustrativeRoi.totalAnnualBenefit).toBeGreaterThan(0);

    rerender(
      <RoiBaselineTemplate
        baseline={illustrativeInput}
        roi={illustrativeRoi}
        sliderSpendCr={5}
        sliderExpiryPct={35}
        onChangeMode={onChangeMode}
        onUpdateMonth={onUpdateMonth}
        onChangeSpendSlider={onChangeSpendSlider}
        onChangeExpirySlider={onChangeExpirySlider}
      />
    );

    fireEvent.change(screen.getByLabelText(/Annual Medicine Spend/i), {
      target: { value: '8' },
    });
    expect(onChangeSpendSlider).toHaveBeenCalledWith(8);

    fireEvent.change(screen.getByLabelText(/Expiry Wastage Reduction/i), {
      target: { value: '45' },
    });
    expect(onChangeExpirySlider).toHaveBeenCalledWith(45);

    await user.click(screen.getByRole('button', { name: /3-Month Baseline/i }));
    expect(onChangeMode).toHaveBeenCalledWith('real_3m');
  });
});
