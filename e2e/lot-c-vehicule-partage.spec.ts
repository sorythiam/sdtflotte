import { expect, test } from '@playwright/test';
import { failOnErrors, localInput, login } from './helpers';

// Lot C : libérer un véhicule VTC pour une location, puis annuler.

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('libérer un véhicule VTC : aperçu, message au chauffeur, location possible ces jours-là seulement, annulation', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc/contrats');
  await page.locator('tbody tr', { hasText: 'Modou Faye' }).locator('a').first().click();
  await page.getByRole('button', { name: 'Libérer ce véhicule du… au…' }).click();
  const m = page.locator('.modal');
  await m.getByLabel('Du', { exact: true }).fill(day(2));
  await m.getByLabel('Au', { exact: true }).fill(day(3));
  await expect(m.getByRole('status')).toContainText(/jours? sans versement, soit .* non dus/);
  await m.getByRole('button', { name: 'Libérer', exact: true }).click();
  await expect(m.getByRole('heading', { name: 'Véhicule libéré' })).toBeVisible();
  await expect(m.getByRole('link', { name: /Prévenir Modou Faye sur WhatsApp/ })).toHaveAttribute('href', /wa\.me\/.*repris/);
  await m.getByRole('button', { name: 'Fermer', exact: true }).click();
  await expect(page.getByText('Véhicule libéré', { exact: true })).toBeVisible();

  // Location : proposée sur les jours libérés, pas au-delà.
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).first().click();
  const r = page.locator('.modal');
  await r.getByLabel('Départ').fill(localInput(2, 9));
  await r.getByLabel('Retour prévu').fill(localInput(3, 18));
  const opt = r.locator('label.field', { hasText: /^Véhicule/ }).locator('option', { hasText: 'Celerio' });
  await expect(opt).not.toHaveAttribute('disabled', '');
  await r.getByLabel('Retour prévu').fill(localInput(4, 18));
  await expect(opt).toHaveAttribute('disabled', '');
  await r.getByRole('button', { name: 'Fermer la fenêtre' }).click();

  // Annuler la libération : le véhicule revient au chauffeur.
  await page.goto('/vtc/contrats');
  await page.locator('tbody tr', { hasText: 'Modou Faye' }).locator('a').first().click();
  await page.getByRole('button', { name: 'Annuler la libération' }).click();
  await expect(page.getByText('Libération annulée')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Annuler la libération' })).toHaveCount(0);
  check();
});

test('rentabilité : le détail par métier apparaît dès que plusieurs métiers rapportent', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/rentabilite');
  await expect(page.getByText(/locations, versements VTC et excursions/)).toBeVisible();
  await expect(page.getByText(/un jour partagé ne compte qu’une fois/)).toBeVisible();
  check();
});
