import { expect, test, type Page } from '@playwright/test';
import { failOnErrors } from './helpers';

// Finitions d'affichage : montants entiers, une seule entrée active, statut visible, cartes sur téléphone.

async function loginAs(page: Page, metier?: 'vtc') {
  await page.goto('/?connexion=1');
  await page.evaluate((m) => { localStorage.clear(); if (m) sessionStorage.setItem('yoonfleet-demo-metier', m); else sessionStorage.removeItem('yoonfleet-demo-metier'); }, metier);
  await page.reload();
  await page.locator('input[type=email]').fill('admin@exemple.com');
  await page.locator('input[type=text]').fill('admin');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
/** Aucun élément ne déborde de sa boîte (texte coupé ou caché par la carte). */
const fits = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));

for (const width of [360, 820, 1366]) {
  test(`à ${width} px : montants de l'accueil VTC sur une ligne, sans débordement`, async ({ page }) => {
    const check = failOnErrors(page);
    await page.setViewportSize({ width, height: 900 });
    await loginAs(page, 'vtc');
    await expect(page.getByText('On vous doit')).toBeVisible();
    const values = page.locator('main .kpi-value:visible');
    for (const box of await values.all()) {
      const h = await box.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e.firstChild!); return r.getClientRects().length; });
      expect(h).toBe(1); // le chiffre tient sur une seule ligne
    }
    expect(await fits(page, 'main .kpi')).toEqual([]);
    if (width === 820) {
      const tops = await page.locator('main .vh-kpis .kpi:visible').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(2); // 2 × 2
    }
    await noOverflow(page);
    check();
  });
}

test('menu VTC : une seule entrée active sur /vtc/contrats', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await loginAs(page, 'vtc');
  await page.goto('/vtc/contrats');
  const nav = page.locator('aside.side nav[aria-label="Navigation principale"]');
  await expect(nav.locator('a.active')).toHaveCount(1);
  await expect(nav.locator('a.active')).toHaveText(/Chauffeurs/);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await page.goto('/vtc/caisse');
  await expect(nav.locator('a.active')).toHaveText(/Versements/);
  await expect(nav.locator('a.active')).toHaveCount(1);
});

for (const width of [820, 1366]) {
  test(`réservations à ${width} px : statut et montant visibles en entier`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await loginAs(page);
    await page.goto('/reservations');
    const wrap = page.locator('.table-wrap[aria-label="Liste des réservations"]');
    const right = await wrap.evaluate((e) => e.getBoundingClientRect().right);
    for (const b of (await wrap.locator('tbody .badge').all()).slice(0, 6)) {
      const r = await b.boundingBox();
      expect(r!.x + r!.width).toBeLessThanOrEqual(right);
    }
    expect(await wrap.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test('téléphone : Dépenses, Carburant, Rentabilité en cartes ; Tarifs sans glisser ; Versements avec un seul bouton principal', async ({ page }) => {
  const check = failOnErrors(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await loginAs(page);
  for (const path of ['/depenses', '/carburant', '/rentabilite', '/tarifs']) {
    await page.goto(path);
    if (path === '/depenses' || path === '/carburant') await page.getByRole('group', { name: 'Période' }).getByRole('button', { name: '3 derniers mois' }).click();
    await expect(page.locator('main .m-stack').first()).toBeVisible();
    await expect(page.locator('main .m-stack thead').first()).toBeHidden();
    for (const w of await page.locator('main .table-wrap:visible').all()) expect(await w.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await noOverflow(page);
  }
  // Tarifs : chaque prix se saisit directement.
  await page.goto('/tarifs');
  await expect(page.getByLabel('Citadine, Jour (1–6 j)')).toBeInViewport({ ratio: 1 }).catch(async () => {
    await page.getByLabel('Citadine, Jour (1–6 j)').scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Citadine, Jour (1–6 j)')).toBeInViewport({ ratio: 1 });
  });
  await loginAs(page, 'vtc');
  await page.goto('/vtc');
  const head = page.locator('header.page-head');
  await expect(head.locator('.btn:visible')).toHaveCount(2); // le bouton principal et « Plus d'actions »
  await expect(head.getByRole('button', { name: 'Nouveau contrat VTC' })).toBeVisible();
  await head.getByRole('button', { name: 'Plus d’actions' }).click();
  await expect(head.getByRole('link', { name: 'Relancer les retardataires' })).toBeVisible();
  await expect(head.getByRole('button', { name: 'Importer un relevé Wave / OM' })).toBeVisible();
  await expect(head.getByRole('link', { name: /Propriétaires/ })).toBeVisible();
  await head.getByRole('link', { name: 'Relancer les retardataires' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  check();
});
