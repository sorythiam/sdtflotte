import { expect, test } from '@playwright/test';
import { failOnErrors, field, localInput, login } from './helpers';

// Livraison 2 des consignes UX : client créé depuis la réservation, véhicule en retard, saisie protégée.

test('à 360 px : réservation avec un nouveau client, sans quitter le formulaire', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const check = failOnErrors(page);
  await login(page, 'agent');
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  const m = page.locator('.modal');
  await m.getByLabel('Départ').fill(localInput(2, 9));
  await m.getByLabel('Retour prévu').fill(localInput(4, 9));
  const vehicle = field(m, 'Véhicule');
  const free = await vehicle.locator('option:not([disabled])').allTextContents();
  await vehicle.selectOption({ label: free[1] });
  const box = m.getByRole('combobox', { name: 'Client' });
  await box.fill('Awa Sarr');
  await expect(m.getByRole('listbox')).toBeVisible();
  // Clavier : flèche vers « + Nouveau client », Entrée.
  await box.press('ArrowUp');
  await box.press('Enter');
  await expect(m.getByLabel('Nom', { exact: true })).toHaveValue('Awa Sarr');
  // Annuler ne vide rien : la saisie de la réservation reste.
  await m.locator('.clp-new-form').getByRole('button', { name: 'Annuler' }).click();
  await expect(vehicle).not.toHaveValue('');
  await box.fill('Awa Sarr');
  await m.getByRole('option', { name: /Nouveau client/ }).click();
  // Doublon de téléphone signalé.
  await m.getByLabel('Téléphone', { exact: true }).fill('77 000 00 02');
  await expect(m.getByText(/Ce numéro est celui de/)).toBeVisible();
  await m.getByLabel('Téléphone', { exact: true }).fill('77 555 12 34');
  await m.getByRole('button', { name: 'Ajouter ce client' }).click();
  await expect(m.locator('.clp-selected')).toContainText('Awa Sarr');
  await expect(m.getByText('Pièce et permis à compléter avant la remise des clés.')).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
  await m.getByRole('button', { name: 'Créer la réservation' }).click();
  await expect(page).toHaveURL(/\/reservations\/[\w-]+$/);
  await expect(page.locator('main')).toContainText('Awa Sarr');
  check();
  await ctx.close();
});

test('un client blacklisté est visible mais ne peut pas être choisi', async ({ page }) => {
  await login(page, 'agent');
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  const m = page.locator('.modal');
  await m.getByRole('combobox', { name: 'Client' }).fill('');
  await m.getByRole('combobox', { name: 'Client' }).focus();
  const blocked = m.locator('.clp-list li[aria-disabled="true"]').first();
  if (await blocked.count()) {
    await expect(blocked).toContainText('Blacklisté');
    await blocked.click();
    await expect(m.locator('.clp-selected')).toHaveCount(0);
  }
});

test('véhicule en retard : refusé pour un départ dans 1 h, averti dans 3 jours', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'agent');
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  const m = page.locator('.modal');
  const soon = new Date(Date.now() + 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  await m.getByLabel('Départ').fill(iso(soon));
  await m.getByLabel('Retour prévu').fill(iso(new Date(soon.getTime() + 2 * 86400_000)));
  const hilux = field(m, 'Véhicule').locator('option', { hasText: 'DK-2210-AB' });
  await expect(hilux).toHaveText(/pas encore rentré/);
  await expect(hilux).toHaveAttribute('disabled', '');
  // Dans 3 jours : proposé, avec avertissement.
  await m.getByLabel('Départ').fill(localInput(3, 9));
  await m.getByLabel('Retour prévu').fill(localInput(5, 9));
  await expect(hilux).toHaveText(/en retard/);
  await expect(hilux).not.toHaveAttribute('disabled', '');
  await field(m, 'Véhicule').selectOption({ label: (await hilux.textContent())!.trim() });
  await expect(m.getByText('Ce véhicule est en retard. Vérifiez son retour avant le départ.')).toBeVisible();
  await m.getByRole('button', { name: 'Fermer la fenêtre' }).click();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  check();
});

test('fenêtre de saisie : rien à demander si rien n’a changé, sinon « Abandonner cette saisie ? »', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'agent');
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  await expect(page.locator('.modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal')).toHaveCount(0);
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  const m = page.locator('.modal');
  await m.getByLabel('Départ').fill(localInput(2, 9));
  await page.mouse.click(5, 5);
  await expect(page.getByText('Abandonner cette saisie ?')).toBeVisible();
  await page.getByRole('button', { name: 'Continuer la saisie' }).click();
  await expect(m.getByLabel('Départ')).toHaveValue(localInput(2, 9));
  const close = m.getByRole('button', { name: 'Fermer la fenêtre' });
  const b = await close.boundingBox();
  expect(b!.width).toBeGreaterThanOrEqual(44);
  await close.click();
  await page.getByRole('button', { name: 'Abandonner' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  check();
});
