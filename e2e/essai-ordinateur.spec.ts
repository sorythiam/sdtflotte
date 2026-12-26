import { expect, test } from '@playwright/test';
import { failOnErrors } from './helpers';

// Lot 4 du parcours d'essai : deux panneaux sur ordinateur, connexion retouchée, lien de mot de passe expiré.

const noScroll = (page: import('@playwright/test').Page) =>
  page.evaluate(() => [document.documentElement.scrollHeight - window.innerHeight, document.documentElement.scrollWidth - window.innerWidth]);

test('à 1366 × 768 : deux panneaux, aucune étape ne défile, la page repart du haut', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const check = failOnErrors(page);
  await page.goto('/essai');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/essai?activite=tourisme');
  await expect(page.getByText('Vos excursions vendues à la place, une facture par client.')).toBeVisible();
  await expect(page.getByText('Et ensuite ?')).toBeVisible();
  await expect(page.getByText('Déjà un compte ?').first()).toBeVisible();
  await page.getByLabel('Pays').selectOption('CI');
  expect(await noScroll(page)).toEqual([0, 0]);
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Essai gratuit, vos coordonnées');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await noScroll(page)).toEqual([0, 0]);
  // « Retour » à gauche de « Créer mon espace ».
  const back = await page.getByRole('button', { name: 'Retour' }).boundingBox();
  const create = await page.getByRole('button', { name: 'Créer mon espace' }).boundingBox();
  expect(back!.x).toBeLessThan(create!.x);
  // Saisie conservée si la fenêtre est redimensionnée.
  await page.getByLabel('Nom de votre entreprise').fill('Abidjan Tours');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Nom de votre entreprise')).toHaveValue('Abidjan Tours');
  check();
  await ctx.close();
});

test('connexion : panneau sur ordinateur, onglets de 44 px, « Essai gratuit » court à 360 px', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  await page.goto('/?connexion=1');
  await expect(page.getByText('Pas encore de compte ?')).toBeVisible();
  await expect(page.locator('.au-side')).toContainText('Votre flotte, sur la bonne route.');
  await expect(page.locator('.au-side')).not.toContainText('Et ensuite ?');
  const tab = await page.getByRole('tab', { name: 'Se connecter' }).boundingBox();
  expect(tab!.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 360, height: 640 });
  expect(await page.locator('.tabs .tab-link').innerText()).toBe('Essai gratuit');
  expect((await noScroll(page))[1]).toBe(0);
  await ctx.close();
});

test('nouveau mot de passe : logo et bouton Afficher', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/nouveau-mot-de-passe');
  await expect(page.getByRole('link', { name: 'Yoon Fleet, accueil' })).toBeVisible();
  await page.getByLabel('Nouveau mot de passe').fill('motdepasse');
  await page.getByRole('button', { name: 'Afficher' }).click();
  await expect(page.getByLabel('Nouveau mot de passe')).toHaveAttribute('type', 'text');
});
