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
  await expect(page.getByText('DK-9002-ZZ').locator('visible=true').first()).toBeVisible();

  // Le copilote ouvre une réservation préremplie
  await page.goto('/reservations?nouvelle=1&vehicule=v-celerio&debut=2027-01-03T09:00&fin=2027-01-07T18:00&note=Client%20%C3%A0%20cr%C3%A9er%20%3A%20M.%20Diop');
  const form = page.getByRole('dialog');
  await expect(form.locator('input[type=datetime-local]').first()).toHaveValue('2027-01-03T09:00');
  await expect(form.getByText('Client à créer : M. Diop')).toBeVisible();
  check();
});

test('le copilote n’est pas proposé aux employés', async ({ page }) => {
  await page.goto('/?connexion=1');
  await page.locator('input[type=email]').fill('moussa@exemple.com');
  await page.locator('input[type=text]').fill('employe');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByRole('heading', { name: 'Mes demandes de véhicule' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Copilote/ })).toHaveCount(0);
});

test('conseils du copilote : accueil, page et message réécrit', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  const card = page.locator('section', { has: page.getByRole('heading', { name: /Conseils du copilote/ }) });
  await expect(card).toBeVisible();
  await card.getByRole('link', { name: /Voir les \d+ conseils/ }).click();
  await expect(page.getByRole('heading', { name: 'Conseils du copilote', level: 1 })).toBeVisible();
  await page.locator('li.insight').getByRole('button', { name: 'Message prêt à envoyer' }).first().click();
  const withMsg = page.locator('li.insight', { has: page.locator('textarea') }).first();
  const box = withMsg.locator('textarea');
  const before = await box.inputValue();
  await withMsg.getByRole('button', { name: 'Plus court' }).click();
  await expect(box).not.toHaveValue(before);
  await expect(withMsg.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', /wa\.me/);
  check();
});

test('demande en ligne : réponse préparée avec prix et disponibilité', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/demandes');
  await page.getByRole('button', { name: 'Préparer la réponse' }).first().click();
  const txt = page.locator('textarea').first();
  await expect(txt).toHaveValue(/merci pour votre demande/);
  await expect(page.getByRole('group', { name: 'Réécrire avec le copilote' })).toBeVisible();
  check();
});

test('démo publique : /demo ouvre directement le compte fictif, puis on peut la quitter', async ({ page }) => {
  await page.goto('/demo');
  await expect(page.getByText('Mode démo.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Copilote/ })).toBeVisible();
  await page.getByRole('button', { name: 'Quitter la démo' }).click();
  await expect(page.getByRole('button', { name: 'Quitter la démo' })).toHaveCount(0);
});

test('visite guidée depuis le menu du compte', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.getByRole('button', { name: 'Mon compte' }).first().click();
  await page.getByRole('menuitem', { name: 'Visite guidée' }).click();
  const tour = page.getByRole('dialog', { name: /Bienvenue sur Yoon Fleet/ });
  await expect(tour).toBeVisible();
  await tour.getByRole('button', { name: 'Commencer' }).click();
  await expect(page.locator('.tour-hole')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Bien démarrer' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Votre flotte' })).toBeVisible();
  await page.getByRole('button', { name: 'Passer la visite' }).click();
  await expect(page.locator('.tour')).toHaveCount(0);
  check();
});
