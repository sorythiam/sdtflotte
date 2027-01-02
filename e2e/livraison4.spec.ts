import { test, expect } from '@playwright/test';
import { login } from './helpers';
const pages = ['/', '/reservations', '/vehicules', '/factures', '/clients', '/chauffeurs', '/devis', '/vtc', '/reservations/r-1', '/vtc/vtc-1', '/planning', '/rapports', '/depenses', '/abonnement', '/abonnement/conditions', '/parametres/activites'];
for (const w of [360, 768]) {
  test(`téléphone et tablette : aucune page ne déborde à ${w} px`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, isMobile: w < 700, hasTouch: w < 700 });
    const page = await ctx.newPage();
    await login(page, 'admin');
    const bad: string[] = [];
    for (const p of pages) {
      await page.goto(p); await page.waitForTimeout(400);
      const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 0) bad.push(`${p} +${o}`);
    }
    expect(bad).toEqual([]);
    await ctx.close();
  });
}

test('téléphone : cartes à la place des tableaux, actions regroupées, onglet Locations', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, 'admin');
  await page.goto('/reservations');
  await expect(page.locator('.m-cards .m-card').first()).toBeVisible();
  await expect(page.locator('table.data').first()).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Navigation principale' }).getByText('Locations')).toBeVisible();
  await page.locator('.m-card').first().click();
  await expect(page).toHaveURL(/\/reservations\/r-/);
  await expect(page.getByRole('button', { name: 'Plus d’actions' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contrat PDF' })).toBeHidden();
  await page.getByRole('button', { name: 'Plus d’actions' }).click();
  await expect(page.getByRole('link', { name: 'Contrat PDF' })).toBeVisible();
  await page.goto('/vtc/vtc-1');
  const kpi = page.locator('.kpi-value').first();
  const card = await kpi.locator('xpath=ancestor::*[contains(@class,"kpi")][1]').boundingBox();
  const val = await kpi.boundingBox();
  expect(val!.x + val!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);
  await ctx.close();
});
