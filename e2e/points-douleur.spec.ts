import { expect, test } from '@playwright/test';
import { failOnErrors, field, localInput, login } from './helpers';

test('Carburant : un plein supérieur au réservoir est signalé, rapport de contrôle imprimable', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/carburant');
  // Données d'exemple relatives à aujourd'hui : en début de mois, « Ce mois » est presque vide.
  await page.getByRole('group', { name: 'Période' }).getByRole('button', { name: '3 derniers mois' }).click();
  const box = page.locator('section', { has: page.getByRole('heading', { name: /À vérifier/ }) });
  await expect(box).toContainText('Plein supérieur au réservoir');
  await expect(box).toContainText('DK-9012-AE');
  await box.getByRole('link', { name: 'Rapport de contrôle du mois' }).click();
  await expect(page.getByRole('heading', { name: 'Rapport de contrôle', exact: true })).toBeVisible();
  const paper = page.locator('article.paper');
  await expect(paper).toContainText('Rapport de contrôle de la flotte');
  await expect(paper).toContainText('Anomalies à expliquer');
  await expect(paper).toContainText('Émissions estimées');
  await expect(page.getByRole('button', { name: 'Imprimer ou enregistrer en PDF' })).toBeVisible();
  check();
});

test('Location en retard : procédure de non-retour, démarche notée, dossier de plainte', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'agent');
  await page.goto('/reservations/r-1');
  const card = page.locator('section.overdue-card');
  await expect(card).toContainText('Procédure de non-retour');
  await expect(card).toContainText('de retard');
  await card.getByRole('button', { name: 'Ajouter une note' }).click();
  const m = page.getByRole('dialog');
  await m.locator('textarea').fill('Client injoignable, messagerie');
  await m.getByRole('button', { name: 'Noter' }).click();
  await expect(card).toContainText('Client injoignable, messagerie');
  await page.goto('/reservations/r-1/plainte');
  const paper = page.locator('article.paper');
  await expect(paper).toContainText('Non-restitution d’un véhicule de location');
  await expect(paper).toContainText('DK-2210-AB');
  await expect(paper).toContainText('Client injoignable, messagerie');
  check();
});

test('Dossier client : second contact et trois contrôles avant validation', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'agent');
  await page.goto('/clients/c-diop');
  await expect(page.getByText('Ibrahima Diop (Frère)')).toBeVisible();
  await page.getByRole('button', { name: 'Retirer la validation' }).click();
  const validate = page.getByRole('button', { name: 'Valider le dossier' });
  await expect(validate).toBeDisabled();
  for (const box of await page.locator('fieldset', { hasText: 'Contrôles avant validation' }).locator('input[type=checkbox]').all()) await box.check();
  await expect(validate).toBeEnabled();
  await validate.click();
  await expect(page.getByText(/Dossier vérifié le/)).toBeVisible();
  check();
});

test('Amende : le chauffeur VTC est retrouvé par l’heure du PV, puis refacturé', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/amendes');
  await page.getByRole('button', { name: 'Enregistrer une amende' }).click();
  const m = page.getByRole('dialog');
  await field(m, 'Véhicule').selectOption({ label: 'DK-7301-BF · Suzuki Celerio' });
  await field(m, 'Date et heure').fill(localInput(-1, 10));
  await field(m, 'Montant').fill('6000');
  await field(m, 'Infraction').fill('Excès de vitesse');
  await expect(m.getByText('Modou Faye')).toBeVisible();
  await m.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText(/Amende enregistrée : Modou Faye/)).toBeVisible();
  await page.getByRole('button', { name: 'Ouvrir' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByRole('button', { name: 'Ajouter au compte du chauffeur' }).click();
  await expect(page.getByText('Amende ajoutée au compte du chauffeur')).toBeVisible();
  await expect(d.getByText('Refacturée')).toBeVisible();
  await d.getByRole('link', { name: 'Preuve à imprimer' }).click();
  await expect(page.locator('article.paper')).toContainText('Désignation du conducteur');
  await expect(page.locator('article.paper')).toContainText('VTC-2026-0001');
  check();
});

test('Espace chauffeur : lien créé, solde et reçus visibles sans compte', async ({ page, context }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc/vtc-1');
  await page.getByRole('button', { name: 'Espace chauffeur' }).click();
  const m = page.getByRole('dialog');
  await m.getByRole('button', { name: 'Créer le lien' }).click();
  const url = await m.getByLabel('Lien de l’espace chauffeur').inputValue();
  expect(url).toMatch(/\/ch\/[a-f0-9]{64}$/);
  const p2 = await context.newPage();
  await p2.goto(new URL(url).pathname);
  await expect(p2.getByText(/Espace chauffeur de Modou Faye/)).toBeVisible();
  await expect(p2.getByRole('heading', { name: 'Vos reçus' })).toBeVisible();
  await expect(p2.getByRole('heading', { name: 'Les 14 derniers jours' })).toBeVisible();
  await m.getByRole('button', { name: 'Désactiver le lien' }).click();
  await p2.reload();
  await expect(p2.getByRole('heading', { name: 'Lien inactif' })).toBeVisible();
  check();
});

test('Excursions en ligne : marge du départ, QR code d’hôtel, inscription d’un visiteur', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/sorties/so-1');
  await expect(page.locator('.kpi', { hasText: 'Marge' })).toContainText(/Seuil/);
  await page.goto('/sorties');
  await page.getByRole('button', { name: 'Lien et QR code' }).click();
  const m = page.getByRole('dialog');
  await field(m, 'Pour un hôtel').fill('Hôtel Lamantin');
  await expect(m.getByRole('img', { name: /QR code/ })).toBeVisible();
  const url = await m.getByLabel('Lien de la page des excursions').inputValue();
  expect(url).toContain('/x/demo-location?hotel=H%C3%B4tel%20Lamantin');
  await page.goto(new URL(url).pathname + new URL(url).search);
  await expect(page.getByText('Excursion Lac Rose')).toBeVisible();
  await page.getByRole('button', { name: 'Réserver' }).first().click();
  await expect(field(page, 'Hôtel')).toHaveValue('Hôtel Lamantin');
  await field(page, 'Nom et prénom').fill('Claire Martin');
  await field(page, 'Téléphone').fill('+33 6 12 34 56 78');
  await field(page, 'Adultes').fill('2');
  await page.getByRole('button', { name: /^Réserver 2 places/ }).click();
  await expect(page.getByRole('heading', { name: 'Inscription enregistrée' })).toBeVisible();
  check();
});

test('Bilan carbone : émissions par véhicule, méthode et impression', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/carbone');
  await expect(page.getByRole('heading', { name: 'Bilan carbone', exact: true })).toBeVisible();
  // En janvier, l'année en cours n'a encore presque aucun plein : on prend l'année précédente.
  if (new Date().getMonth() === 0) await page.getByLabel('Période').selectOption('annee_prec');
  const paper = page.locator('article.paper');
  await expect(paper).toContainText('Bilan carbone de la flotte');
  await expect(paper).toContainText('Combustion (scope 1)');
  await expect(paper).toContainText('DK-2210-AB');
  await expect(paper).toContainText('Arrêté du 26 avril 2017');
  await page.getByLabel('Période').selectOption('mois_prec');
  await expect(paper).toContainText('Mois par mois');
  check();
});
