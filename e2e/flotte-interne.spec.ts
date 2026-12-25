import { expect, test } from '@playwright/test';
import { failOnErrors, field, login } from './helpers';

test('flotte interne : mode, service, demande, validation, affectation, départ, retour, carnet de bord, employé', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');

  // Passage en flotte interne : la location disparaît du menu, les demandes apparaissent.
  await page.goto('/parametres');
  await page.getByRole('button', { name: 'Flotte interne de l’entreprise' }).click();
  await expect(page.getByText('Mode flotte interne activé')).toBeVisible();
  const nav = page.locator('aside.side');
  await expect(nav.getByRole('link', { name: 'Demandes' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Clients' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Réservations' })).toHaveCount(0);

  // Un service
  await page.goto('/services');
  await field(page, 'Nouveau service').fill('Projets');
  await page.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.getByRole('row', { name: /Projets/ })).toBeVisible();

  // Demande saisie par le gestionnaire pour un employé
  await page.goto('/flotte/demandes');
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  const dlg = page.getByRole('dialog');
  await field(dlg, 'Pour un employé').fill('Awa Ndiaye');
  await field(dlg, 'Destination').fill('Thiès');
  await field(dlg, 'Motif').fill('Visite du chantier');
  await field(dlg, 'Passagers').fill('3');
  await field(dlg, 'Service').selectOption({ label: 'Projets' });
  await dlg.getByRole('button', { name: 'Envoyer la demande' }).click();

  const toValidate = page.getByRole('region', { name: 'À valider' });
  await expect(toValidate).toContainText('Awa Ndiaye');
  await toValidate.getByRole('button', { name: 'Valider' }).click();

  const toAssign = page.getByRole('region', { name: 'À affecter' });
  await toAssign.getByRole('button', { name: 'Affecter un véhicule' }).click();
  const assign = page.getByRole('dialog');
  const plate = (await assign.locator('select').first().locator('option:checked').textContent())!.split(' · ')[0];
  await assign.getByRole('button', { name: 'Affecter', exact: true }).click();

  const toStart = page.getByRole('region', { name: 'Départs prévus' });
  await expect(toStart).toContainText(plate);
  await toStart.getByRole('button', { name: 'Noter le départ' }).click();
  const start = page.getByRole('dialog');
  const km0 = Number(await field(start, 'Kilométrage').inputValue());
  await start.getByRole('button', { name: 'Noter le départ' }).click();

  const out = page.getByRole('region', { name: 'En sortie' });
  await out.getByRole('button', { name: 'Noter le retour' }).click();
  const ret = page.getByRole('dialog');
  await field(ret, 'Kilométrage au retour').fill(String(km0 + 142));
  await expect(ret).toContainText('142 km parcourus');
  await ret.getByRole('button', { name: 'Noter le retour' }).click();
  await expect(page.getByText(/142 km/).first()).toBeVisible();

  await page.goto('/flotte/carnet');
  await expect(page.locator('table.data')).toContainText(plate);
  await expect(page.locator('table.data')).toContainText('Awa Ndiaye');
  await expect(page.getByText('142 km parcourus')).toBeVisible();

  // Coûts par service : les 142 km vont au service Projets
  await page.goto('/flotte/couts');
  const projets = page.getByRole('region', { name: 'Par service' }).getByRole('row', { name: /Projets/ });
  await expect(projets).toContainText('142');
  await page.goto('/planning');
  await expect(page.getByRole('button', { name: 'Demandes de véhicule' })).toBeVisible();

  // L'employé : seulement ses demandes
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Se déconnecter' }).click();
  await page.goto('/?connexion=1');
  await page.locator('input[type=email]').fill('moussa@exemple.com');
  await page.locator('input[type=text]').fill('employe');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByRole('heading', { name: 'Mes demandes de véhicule' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Flotte' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  const mine = page.getByRole('dialog');
  await expect(field(mine, 'Pour un employé')).toHaveCount(0);
  await field(mine, 'Destination').fill('Saint-Louis');
  await field(mine, 'Motif').fill('Formation');
  await mine.getByRole('button', { name: 'Envoyer la demande' }).click();
  await expect(page.getByRole('region', { name: 'Mes demandes' })).toContainText('Saint-Louis');
  await expect(page.getByRole('region', { name: 'Mes demandes' })).toContainText('À valider');
  await page.goto('/vehicules');
  await expect(page.getByRole('heading', { name: 'Mes demandes de véhicule' })).toBeVisible();
  check();
});
