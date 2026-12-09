import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: [
        'src/engine/**/*.ts',
        'src/store/supplyReducer.ts',
        'src/utils/format.ts',
        'src/utils/csvImport.ts',
        'server/auth.ts',
        'server/ai/numericVerifier.ts',
        'server/db/auditStore.ts',
        'server/db/userStore.ts',
        'server/routes/aiRoutes.ts',
        'server/routes/authRoutes.ts',
        'server/routes/routeUtils.ts',
        'src/components/AccessibleChartWrapper.tsx',
        'src/components/SidebarNav.tsx',
        'src/components/roi/RoiBaselineTemplate.tsx',
      ],
      exclude: [
        'src/engine/**/*.test.ts',
        'src/engine/**/types.ts',
        'src/engine/engine.worker.ts',
        'src/engine/supplyEngine.ts',
      ],
      thresholds: {
        lines: 90,
        branches: 85,
      },
    },
  },
});
