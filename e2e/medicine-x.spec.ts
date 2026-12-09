import { expect, test } from '@playwright/test';

test.describe('Medicine X Clinical Redistribution Story (Real Browser + Keyboard-Only)', () => {
  test('opens Medicine X Why drawer via keyboard, traps focus, approves with keyboard only, and persists across reload', async ({
    page,
  }) => {
    await page.goto('/');

    // Wait for dashboard heading and Top-5 Priority Actions to hydrate
    await expect(page.getByRole('heading', { name: /Action Center/i }).first()).toBeVisible();

    // Verify active nav button exposes aria-current="page"
    const overviewNav = page.getByRole('button', { name: /Action Center/i }).first();
    await expect(overviewNav).toHaveAttribute('aria-current', 'page');

    // Locate the Medicine X transfer card button in Top-5 Priority Actions and activate via keyboard Enter
    const medXButton = page
      .getByRole('button', { name: /Insulin Glargine.*Med X|Med X.*Insulin Glargine/i })
      .first();
    await expect(medXButton).toBeVisible();
    await medXButton.focus();
    await page.keyboard.press('Enter');

    // Verify Why & Approval dialog opens and traps focus
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Insulin Glargine/i).first()).toBeVisible();
    await expect(dialog.getByText(/Donor Safety Lock/i).first()).toBeVisible();

    // Tab several times and ensure focus stays inside the modal dialog
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const focusInsideDialog = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(focusInsideDialog).toBe(true);
    }

    // Trigger keyboard-only approval using the documented 'a' shortcut or focused Approve button
    const approveBtn = dialog.getByRole('button', { name: /Fast-Track Approve|Approve/i }).first();
    await expect(approveBtn).toBeVisible();
    await approveBtn.focus();
    await page.keyboard.press('Enter');

    // Confirm status transitions to approved (Dispatch Transfer button appears)
    await expect(dialog.getByRole('button', { name: /Dispatch Transfer/i })).toBeVisible();

    // Close drawer via Escape key
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Reload page and confirm SQLite persisted the approved Medicine X state
    await page.reload();
    await expect(page.getByRole('heading', { name: /Action Center/i }).first()).toBeVisible();
    await expect(page.getByText(/approved/i).first()).toBeVisible();
  });
});
