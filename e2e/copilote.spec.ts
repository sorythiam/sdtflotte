import { expect, test } from '@playwright/test';
import { failOnErrors, field, login } from './helpers';

// Une image PNG de 1 × 1 pixel suffit : le copilote de démonstration ne lit pas vraiment la photo.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('copilote : un message, deux opérations confirmées', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.getByRole('button', { name: /Copilote/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('textarea').fill('Modou a versé 15 000 par Wave\nPlein de 40 litres pour la Celerio à 31 000');
  await dlg.getByRole('button', { name: 'Préparer' }).click();
  await expect(dlg.getByText('Versement VTC')).toBeVisible();
  await expect(dlg.getByText('Dépense')).toBeVisible();
  await expect(field(dlg.locator('.cp-card').nth(1), 'Litres')).toHaveValue('40');
  await dlg.getByRole('button', { name: 'Tout confirmer (2)' }).click();
  await expect(dlg.getByText(/✓ Versement de Modou Faye enregistré/)).toBeVisible();
  await expect(dlg.getByText(/✓ Carburant enregistrée sur DK-7301-BF/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Terminer' }).click();

  await page.goto('/vtc/vtc-1');
  await expect(page.getByText('Saisi avec le copilote').first()).toBeVisible();
  check();
});

test('copilote : photo d’un ticket, véhicule corrigé avant confirmation', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.getByRole('button', { name: /Copilote/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('input[type=file]').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: PNG });
  await expect(dlg.getByText('ticket.png')).toBeVisible();
  await dlg.getByRole('button', { name: 'Préparer' }).click();
  await expect(dlg.getByText(/Ticket de carburant/)).toBeVisible();
  await expect(dlg.getByText('À vérifier')).toBeVisible();
  await field(dlg, 'Véhicule').selectOption('v-celerio');
  await dlg.getByRole('button', { name: 'Confirmer' }).click();
  await expect(dlg.getByText(/✓ Carburant enregistrée/)).toBeVisible();
  check();
});

test('copilote : une question quand la phrase n’est pas comprise, rien d’enregistré', async ({ page }) => {
  await login(page, 'direction');
  await page.getByRole('button', { name: /Copilote/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('textarea').fill('bonjour');
  await dlg.getByRole('button', { name: 'Préparer' }).click();
  await expect(dlg.getByText('Question')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Confirmer' })).toHaveCount(0);
  await expect(dlg.getByRole('button', { name: 'Terminer' })).toBeVisible();
});

test('import du cahier par le copilote, puis réservation préremplie', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vehicules');
  await page.getByRole('button', { name: /Importer depuis Excel/ }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByText(/Pas de fichier \? Photo du cahier/).click();
  await dlg.locator('input[type=file][multiple]').setInputFiles({ name: 'cahier.png', mimeType: 'image/png', buffer: PNG });
  await expect(dlg.getByText(/deux véhicules lus/)).toBeVisible();
  await expect(dlg.getByText('DK-9001-ZZ')).toBeVisible();
  await dlg.getByRole('button', { name: /Importer 2 véhicules/ }).click();
  await expect(page.getByText('DK-9002-ZZ').first()).toBeVisible();

  // Le copilote ouvre une réservation préremplie
  await page.goto('/reservations?nouvelle=1&vehicule=v-celerio&debut=2027-01-03T09:00&fin=2027-01-07T18:00&note=Client%20%C3%A0%20cr%C3%A9er%20%3A%20M.%20Diop');
  const form = page.getByRole('dialog');
  await expect(form.locator('input[type=datetime-local]').first()).toHaveValue('2027-01-03T09:00');
  await expect(form.getByText('Client à créer : M. Diop')).toBeVisible();
  check();
});

test('le copilote n’est pas proposé aux employés', async ({ page }) => {
  await page.goto('/?connexion=1');
  await page.locator('input[type=email]').fill('moussa@sdt.sn');
  await page.locator('input[type=text]').fill('employe');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByRole('heading', { name: 'Mes demandes de véhicule' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Copilote/ })).toHaveCount(0);
});
