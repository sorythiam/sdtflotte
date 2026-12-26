import { expect, test } from '@playwright/test';
import { failOnErrors, login } from './helpers';

// Livraison 5 des consignes UX : simplification et finitions.

test('nouveau véhicule : 5 champs, le reste replié, puis Compléter ou Ajouter un autre', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/vehicules?v=nouveau');
  const m = page.locator('.modal');
  await expect(m.getByLabel('Kilométrage', { exact: true })).toHaveValue('');
  await expect(m.getByLabel('Assurance valable jusqu’au')).toBeHidden();
  await m.getByLabel('Immatriculation').fill('DK-0001-ZZ');
  await m.getByLabel('Marque').fill('Toyota');
  await m.getByLabel('Modèle').fill('Corolla');
  await m.getByLabel('Kilométrage', { exact: true }).fill('42000');
  await m.getByText('Ajouter plus de détails').click();
  await expect(m.getByLabel('Assurance valable jusqu’au')).toBeVisible();
  await m.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByText('Véhicule ajouté. Ajoutez l’assurance et la visite technique pour être alerté à temps.')).toBeVisible();
  await page.getByRole('button', { name: 'Compléter' }).click();
  await expect(page.locator('.modal').getByLabel('Assurance valable jusqu’au')).toBeVisible();
  await expect(page.locator('.modal').getByLabel('Kilométrage', { exact: true })).toHaveValue('42000');
  check();
});

test('menu : Flotte en 4 onglets, Dépenses avec Carburant et Amendes, Tarifs et rubriques dans Paramètres', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/vehicules');
  const sub = page.getByRole('navigation', { name: 'Rubriques Flotte' });
  await expect(sub.getByRole('link')).toHaveText(['Véhicules', 'Chauffeurs', 'Entretiens', 'Dépenses']);
  await page.goto('/carburant');
  await expect(sub.getByRole('link', { name: 'Dépenses' })).toHaveClass(/active/);
  await expect(page.getByRole('navigation', { name: 'Rubriques des dépenses' }).getByRole('link')).toHaveText(['Toutes', 'Carburant', 'Amendes']);
  await page.goto('/controle');
  await expect(page.getByRole('navigation', { name: 'Rubriques Finances' }).getByRole('link', { name: 'Contrôle' })).toHaveClass(/active/);
  await page.goto('/parametres');
  const rub = page.getByRole('navigation', { name: 'Rubriques des paramètres' });
  await expect(rub.getByRole('link')).toHaveText(['Entreprise', 'Contrats', 'Paiements et factures', 'Réservation en ligne', 'Mes activités', 'Notifications', 'Mon compte']);
  await expect(page.getByRole('heading', { name: 'Entreprise', exact: true })).toBeVisible();
  await rub.getByRole('link', { name: 'Notifications' }).click();
  await expect(page).toHaveURL(/\/parametres\/notifications$/);
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  // Rubrique non enregistrée : avertissement avant de la quitter.
  await rub.getByRole('link', { name: 'Entreprise' }).click();
  await page.getByLabel('Nom').first().fill('Nom provisoire');
  await rub.getByRole('link', { name: 'Mon compte' }).click();
  await expect(page.getByText('Modifications non enregistrées dans cette rubrique.')).toBeVisible();
  await page.getByRole('button', { name: 'Quitter sans enregistrer' }).click();
  await expect(page).toHaveURL(/\/parametres\/compte$/);
  await page.goto('/vehicules');
  await expect(page.getByText(/^\d+ véhicules · quota/)).toBeVisible();
  check();
});
