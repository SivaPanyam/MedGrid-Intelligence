import { ChevronRight, PlayCircle, X } from 'lucide-react';
import type { NavViewId } from '../hooks/useSupplyStore';

export interface DemoStep {
  step: number;
  title: string;
  duration: string;
  script: string;
  targetView: NavViewId;
  actionLabel: string;
  actionType:
    | 'open_med_x_why'
    | 'focus_heatmap'
    | 'focus_top5'
    | 'open_med_x_timeline'
    | 'trigger_y_outbreak'
    | 'open_roi';
}

export const DEMO_SCRIPT_STEPS: DemoStep[] = [
  {
    step: 1,
    title: 'Problem',
    duration: '30s',
    script:
      'Facility A (Mysuru DGH) has only 5 units of Medicine X (4 days left), while Facility B holds 100 units with 40 at expiry risk in 30 days.',
    targetView: 'overview',
    actionLabel: 'Highlight Heatmap',
    actionType: 'focus_heatmap',
  },
  {
    step: 2,
    title: 'Prediction',
    duration: '60s',
    script:
      'Inspect the 30-day stockout trajectory with an 80% prediction interval showing Facility A depleting in 3–5 days.',
    targetView: 'timeline',
    actionLabel: 'Open Med X Timeline',
    actionType: 'open_med_x_timeline',
  },
  {
    step: 3,
    title: 'Prioritisation',
    duration: '30s',
    script:
      'Daily Top-5 Action List prevents alert overload—ranking Medicine X #1 by criticality tier, urgency, patient impact, and data confidence.',
    targetView: 'overview',
    actionLabel: 'Focus Top-5 Queue',
    actionType: 'focus_top5',
  },
  {
    step: 4,
    title: 'Explanation',
    duration: '45s',
    script:
      'Open the Why Drawer to inspect deterministic reason codes, donor safety-stock lock, and generate a live Gemini plain-language briefing.',
    targetView: 'overview',
    actionLabel: 'Open Med X Why Panel',
    actionType: 'open_med_x_why',
  },
  {
    step: 5,
    title: 'Action & Donor Trust',
    duration: '60s',
    script:
      'Verify Facility B drops from 50d to 35d cover (well above safety lock) and approve the 20-unit transfer with one tap.',
    targetView: 'overview',
    actionLabel: 'Review & Approve B → A',
    actionType: 'open_med_x_why',
  },
  {
    step: 6,
    title: 'Procurement Stress Test',
    duration: '45s',
    script:
      'Trigger the Medicine Y Outbreak (A demand 2.0 → 4.0/day) so redistribution alone cannot close the gap—activating consolidated MOQ procurement and clinician substitute alerts.',
    targetView: 'timeline',
    actionLabel: 'Run Med Y Outbreak',
    actionType: 'trigger_y_outbreak',
  },
  {
    step: 7,
    title: 'Value & ₹ ROI',
    duration: '30s',
    script:
      'Review the Finance ROI Tracker: ₹8.0L expiry wastage avoided, ₹2.5L emergency premium avoided, ₹5.0L purchases avoided, ~8-month payback.',
    targetView: 'district_roi',
    actionLabel: 'Open ROI Tracker',
    actionType: 'open_roi',
  },
];

interface DemoWalkthroughBarProps {
  activeStep: number;
  onSelectStep: (step: DemoStep) => void;
  onClose: () => void;
}

export function DemoWalkthroughBar({ activeStep, onSelectStep, onClose }: DemoWalkthroughBarProps) {
  const current = DEMO_SCRIPT_STEPS.find((s) => s.step === activeStep) || DEMO_SCRIPT_STEPS[0];
  const next = DEMO_SCRIPT_STEPS.find((s) => s.step === activeStep + 1);

  return (
    <div className="no-print border-b border-teal-200 bg-teal-50/70 px-6 py-3">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-teal-900">
            <PlayCircle className="h-4 w-4 text-teal-700 shrink-0" />
            <span>5-Minute Prototype Demo Guide</span>
            <span className="text-teal-400" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-teal-700">
              Step {current.step} of {DEMO_SCRIPT_STEPS.length} ({current.duration})
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {DEMO_SCRIPT_STEPS.map((s) => (
              <button
                key={s.step}
                type="button"
                aria-current={s.step === activeStep ? 'step' : undefined}
                onClick={() => onSelectStep(s)}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  s.step === activeStep
                    ? 'bg-teal-700 text-white'
                    : 'text-teal-800 hover:bg-teal-100'
                }`}
              >
                {s.step}. {s.title}
              </button>
            ))}
            <button
              onClick={onClose}
              aria-label="Hide demo guide"
              className="ml-2 rounded p-1 text-teal-700 hover:bg-teal-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-teal-200/70 pt-2">
          <p className="text-sm text-slate-700 max-w-4xl">
            <strong className="font-semibold text-slate-900">{current.title}:</strong>{' '}
            {current.script}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => onSelectStep(current)}
              className="whitespace-nowrap rounded-md border border-teal-700 bg-white px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 transition-colors"
            >
              {current.actionLabel}
            </button>
            {next && (
              <button
                onClick={() => onSelectStep(next)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                Next: {next.title}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
