import { expect, test, type Page } from '@playwright/test';
import { failOnErrors, login } from './helpers';

const quote = (page: Page) => page.locator('#payer').locator('..').locator('.quote-box');

async function payWithWave(page: Page) {
  await expect(page.getByRole('heading', { name: 'Page de paiement' })).toBeVisible();
  await page.getByRole('button', { name: 'Payer avec Wave' }).click();
  await expect(page.getByText('Merci, paiement reçu.')).toBeVisible();
}

test('abonnement : 12 mois présélectionnés, calculateur, mise en service incluse, facture ligne par ligne', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/abonnement');
  await expect(page.getByRole('button', { name: '12 mois · le meilleur prix' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/mensuel|Essentiel|Mise en service : 100/i)).toHaveCount(0);
  // Cas du tableau : location et excursions, 10 véhicules, 12 mois = 778 800 TTC.
  await page.getByLabel('Nombre de véhicules').fill('10');
  const vtc = page.getByRole('checkbox', { name: /Chauffeurs VTC/ });
  const tour = page.getByRole('checkbox', { name: /Excursions et navettes/ });
  if (await vtc.isChecked()) await vtc.uncheck();
  if (!(await tour.isChecked())) await tour.check();
  await expect(quote(page)).toContainText('778 800');
  await expect(quote(page)).toContainText('Installation et configuration incluses');
  // 6 mois : VTC, 10 véhicules = 350 460 TTC.
  await page.getByRole('button', { name: '6 mois' }).click();
  await tour.uncheck();
  await vtc.check();
  await expect(quote(page)).toContainText('350 460');
  await page.getByRole('button', { name: /^Payer 350 460/ }).click();
  await payWithWave(page);
  await expect(page.getByText(/abonnement de six mois est actif pour 10 véhicules/)).toBeVisible();
  await page.getByRole('link', { name: /Voir la facture YF-/ }).click();
  const paper = page.locator('.paper');
  await expect(paper).toContainText('Période du');
  await expect(paper).toContainText('durée : six mois');
  await expect(paper).toContainText('Véhicule, location comprise : 10 ×');
  await expect(paper).toContainText('Métier Chauffeurs VTC, au forfait');
  await expect(paper).toContainText('Mise en service : incluse');
  await expect(paper).toContainText('350 460');
  await expect(page.locator('.paper .ct-head')).not.toContainText('Tabibou');
  await expect(page.locator('.paper .ct-legal')).toContainText('est édité par');
  await page.screenshot({ path: 'test-results/facture-abonnement.png', fullPage: true });
  await page.goto('/abonnement');
  const state = page.locator('section', { hasText: 'Votre abonnement' }).first();
  await expect(state).toContainText('6 mois');
  await expect(state).toContainText('Chauffeurs VTC');
  await expect(state).toContainText('sur 10 prévus');
  check();
});

test('abonnement : ajout d’un métier en cours de période, au prorata, échéance inchangée', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/abonnement');
  await page.getByLabel('Nombre de véhicules').fill('10');
  for (const name of [/Chauffeurs VTC/, /Excursions et navettes/]) {
    const box = page.locator('#payer').locator('..').getByRole('checkbox', { name });
    if (await box.isChecked()) await box.uncheck();
  }
  await expect(quote(page)).toContainText('495 600');
  await page.getByRole('button', { name: /^Payer 495 600/ }).click();
  await payWithWave(page);
  await page.goto('/abonnement');
  const change = page.locator('section', { has: page.getByRole('heading', { name: 'Modifier pendant la période' }) });
  await change.getByRole('checkbox', { name: /Chauffeurs VTC/ }).check();
  await expect(change.locator('.quote-box')).toContainText('TTC jusqu’au');
  await change.getByRole('button', { name: /Payer l’ajout/ }).click();
  await payWithWave(page);
  await expect(page.getByText('Votre ajout est actif jusqu’à la fin de la période')).toBeVisible();
  await page.goto('/vtc');
  await expect(page.getByText('Métier non inclus')).toHaveCount(0);
  // Une baisse attend le renouvellement.
  await page.goto('/abonnement');
  await change.getByLabel('Nombre de véhicules').fill('8');
  await expect(change).toContainText('pris en compte au renouvellement');
  check();
});

test('métier non payé : présenté avec son prix, essai de 7 jours une fois, données en lecture seule', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/abonnement');
  for (const name of [/Chauffeurs VTC/, /Excursions et navettes/]) {
    const box = page.locator('#payer').locator('..').getByRole('checkbox', { name });
    if (await box.isChecked()) await box.uncheck();
  }
  await page.getByRole('button', { name: /^Payer/ }).click();
  await payWithWave(page);
  await page.goto('/vtc');
  await expect(page.getByText('Métier non inclus')).toBeVisible();
  await expect(page.getByText('+ 10 000 FCFA HT')).toBeVisible();
  await page.getByRole('button', { name: 'Les consulter en lecture seule' }).click();
  await expect(page.getByText(/Lecture seule : Chauffeurs VTC/)).toBeVisible();
  await page.goto('/sorties');
  await expect(page.getByText('Métier non inclus')).toBeVisible();
  await page.getByRole('button', { name: 'Essayer 7 jours' }).click();
  await expect(page.getByText('Métier non inclus')).toHaveCount(0);
  // Mes activités : le prix du métier à côté du bouton, sur un compte payant.
  await page.goto('/parametres/activites');
  await expect(page.getByText('+ 10 000 FCFA HT par mois, au forfait')).toBeVisible();
  await expect(page.getByText(/Essai gratuit jusqu’au/)).toBeVisible();
  check();
});

test('flotte d’entreprise : à part, sur devis', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/abonnement');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Flotte d’entreprise' }) });
  await expect(card).toContainText('4 500 FCFA HT');
  await card.getByRole('button', { name: 'Demander un devis' }).click();
  await card.getByLabel('Nombre de véhicules').fill('30');
  await expect(card).toContainText('1 620 000');
  await card.getByRole('button', { name: 'Envoyer la demande' }).click();
  await expect(card.getByText('Demande de devis envoyée')).toBeVisible();
});

test('conditions d’abonnement : 6 ou 12 mois, mise en service incluse, pas de mensuel', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/abonnement/conditions');
  await expect(page.getByRole('heading', { name: 'Conditions d’abonnement' })).toBeVisible();
  await expect(page.locator('.terms')).toContainText('Il n’existe pas de paiement mensuel');
  await expect(page.locator('.terms')).toContainText('Mise en service (installation et configuration) : incluse');
});

test('abonnement : un agent ne peut pas payer', async ({ page }) => {
  await login(page, 'agent');
  await page.goto('/abonnement');
  await expect(page.getByText('Seul l’administrateur du compte peut payer')).toBeVisible();
});
