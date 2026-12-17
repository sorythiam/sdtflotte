import { expect, test } from '@playwright/test';
import { failOnErrors, field, localInput, login } from './helpers';

test('excursion : inscription adulte et enfant, encaissement, facture individuelle', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/sorties');
  await expect(page.getByRole('heading', { name: 'Excursions et navettes', level: 1 })).toBeVisible();
  await expect(page.locator('table.d-only').getByRole('row', { name: /Navette AIBD → Saly/ })).toContainText('Véhicule à affecter');

  await page.locator('table.d-only').getByRole('link', { name: 'Excursion Lac Rose' }).click();
  await expect(page.getByRole('heading', { name: 'Excursion Lac Rose' })).toBeVisible();
  await expect(page.locator('.kpi', { hasText: 'Places' })).toContainText('5/14');

  await page.getByRole('button', { name: 'Inscrire un client' }).click();
  const dlg = page.getByRole('dialog');
  await field(dlg, 'Nom').fill('Awa Ndiaye');
  await field(dlg, 'Téléphone').fill('+221 77 555 44 33');
  await field(dlg, 'Hôtel').fill('Royam Saly');
  await field(dlg, 'Chambre').fill('12');
  await field(dlg, 'Adultes').fill('2');
  await field(dlg, 'Enfants').fill('2');
  await expect(dlg).toContainText('catalogue 80');
  await dlg.getByRole('button', { name: 'Inscrire', exact: true }).click();
  await expect(page.locator('.kpi', { hasText: 'Places' })).toContainText('9/14');
  const row = page.locator('table.d-only').getByRole('row', { name: /Awa Ndiaye/ });
  await expect(row).toContainText('2 adultes + 2 enfants');

  await row.getByRole('button', { name: 'Encaisser' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(row).toContainText('Payé');
  await row.getByRole('button', { name: 'Facture' }).click();
  await row.getByRole('link', { name: /^FA-/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Facture FA-');
  await expect(page.locator('.paper')).toContainText('Excursion Lac Rose');
  await expect(page.getByText('Payée').first()).toBeVisible();

  await page.goto('/sorties/so-1/feuille');
  await expect(page.locator('.paper table')).toContainText('Royam Saly');
  await expect(page.locator('.paper table')).toContainText('Claire Martin');
  check();
});

test('relevé d’hôtel et navette regroupée par vol', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/sorties/releves');
  const d = new Date(Date.now() + 4 * 86400000);
  await page.getByRole('combobox').selectOption(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  const hotel = page.locator('section', { has: page.getByRole('heading', { name: 'Hôtel Lamantin Saly' }) });
  await expect(hotel).toContainText('Jonas Weber');
  await hotel.getByRole('button', { name: /Émettre le relevé/ }).click();
  const emitted = page.locator('section', { has: page.getByRole('heading', { name: 'Relevés émis' }) });
  await expect(emitted).toContainText('Hôtel Lamantin Saly');
  await emitted.getByRole('button', { name: 'Enregistrer un règlement' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(emitted).toContainText('Payée');

  await page.goto('/sorties');
  await page.getByRole('button', { name: 'Placer un voyageur sur une navette' }).click();
  const dlg = page.getByRole('dialog');
  await field(dlg, 'Heure d’atterrissage').fill(localInput(1, 14));
  await field(dlg, 'Places').fill('2');
  await dlg.getByRole('button', { name: 'Inscrire ici' }).click();
  await field(page.getByRole('dialog'), 'Nom').fill('Marco Rossi');
  await field(page.getByRole('dialog'), 'Téléphone').fill('+39 333 123 4567');
  await field(page.getByRole('dialog'), 'N° de vol').fill('az884');
  await page.getByRole('dialog').getByRole('button', { name: 'Inscrire', exact: true }).click();
  await page.goto('/sorties/so-2');
  await expect(page.locator('table.d-only').getByRole('row', { name: /Marco Rossi/ })).toContainText('AZ884');

  await page.goto('/planning/sorties');
  await expect(page.getByRole('heading', { name: 'Planning des excursions et navettes' })).toBeVisible();
  await expect(page.locator('.cal-chip', { hasText: 'Navette AIBD → Saly' })).toContainText('véhicule à affecter');
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Par excursion' }) })).toContainText('Excursion Lac Rose');
  check();
});
