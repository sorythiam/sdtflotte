import { expect, test, type Page } from '@playwright/test';
import { failOnErrors } from './helpers';

// Lot A des consignes « menu et offre par métier ».

type Role = 'admin' | 'direction' | 'agent' | 'comptable' | 'mecanicien';

/** Connexion démo ; `metier` simule un compte qui n'a choisi que ce métier (comme /demo?metier=vtc). */
async function loginAs(page: Page, role: Role, metier?: 'vtc' | 'location', patchOrg?: Record<string, unknown>) {
  await page.goto('/?connexion=1');
  await page.evaluate(({ metier }) => {
    localStorage.clear();
    if (metier) sessionStorage.setItem('yoonfleet-demo-metier', metier);
    else sessionStorage.removeItem('yoonfleet-demo-metier');
  }, { metier });
  await page.reload();
  await page.locator('input[type=email]').fill(`${role}@exemple.com`);
  await page.locator('input[type=text]').fill(role);
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  if (patchOrg) {
    await page.evaluate((p) => {
      const s = JSON.parse(localStorage.getItem('yoonfleet-demo-v2')!);
      Object.assign(s.org, p);
      localStorage.setItem('yoonfleet-demo-v2', JSON.stringify(s));
    }, patchOrg);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  }
  // La visite guidée ne gêne pas les tests.
  const skip = page.getByRole('button', { name: /Passer|Plus tard|Fermer la visite/ });
  if (await skip.first().isVisible().catch(() => false)) await skip.first().click();
}

const side = (page: Page) => page.locator('aside.side nav[aria-label="Navigation principale"]');
const bottom = (page: Page) => page.locator('nav.bottombar');
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

test('compte sans métier choisi (cas SDT) : exactement le menu d’avant, sans « Ajouter une activité »', async ({ page }) => {
  const check = failOnErrors(page);
  await loginAs(page, 'admin');
  await expect(side(page).getByRole('link')).toHaveText(['Accueil', 'Planning', 'Réservations', 'Flotte', 'Clients', 'Finances', 'Chauffeurs VTC', 'Paramètres'].map((l) => new RegExp('^' + l)));
  await expect(page.getByText('Ajouter une activité')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  check();
});

for (const width of [1440, 820]) {
  test(`compte VTC à ${width} px : menu VTC, accueil des versements, rien de la location`, async ({ page }) => {
    const check = failOnErrors(page);
    await page.setViewportSize({ width, height: 900 });
    await loginAs(page, 'admin', 'vtc');
    await expect(side(page).getByRole('link')).toHaveText(['Accueil', 'Versements', 'Chauffeurs', 'Flotte', 'Finances', 'Paramètres', 'Ajouter une activité'].map((l) => new RegExp(l)));
    await expect(page.getByRole('heading', { name: 'Versements du jour' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enregistrer un versement' })).toBeVisible();
    await expect(page.getByText('Versé aujourd’hui')).toBeVisible();
    await expect(page.getByText('On vous doit')).toBeVisible();
    await expect(page.getByText('Versé ce mois')).toBeVisible();
    // Ni réservation, ni client, ni tarif de location : menu, accueil et guide.
    const text = (await side(page).innerText()) + (await page.locator('main').innerText());
    expect(text).not.toMatch(/réservation|client|tarif/i);
    await noOverflow(page);
    // Finances garde Rentabilité, Contrôle et Bilan carbone, sans les factures.
    await side(page).getByRole('link', { name: 'Finances' }).click();
    const fin = page.getByRole('navigation', { name: 'Rubriques Finances' });
    await expect(fin.getByRole('link')).toHaveText(['Rentabilité', 'Contrôle', 'Bilan carbone']);
    check();
  });
}

test('compte VTC sur téléphone (360 px) : barre du bas VTC, versement en 3 appuis', async ({ page }) => {
  const check = failOnErrors(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await loginAs(page, 'agent', 'vtc');
  await expect(bottom(page).locator('a, button')).toHaveText(['Accueil', 'Versements', 'Chauffeurs', 'Flotte', 'Plus'].map((l) => new RegExp(l)));
  await expect(page.getByText('Versé ce mois')).toBeHidden();
  await noOverflow(page);
  // 1 : le bouton jaune ; 2 : le chauffeur ; 3 : Enregistrer (la saisie du montant ne compte pas).
  await page.getByRole('button', { name: 'Enregistrer un versement' }).click();
  const pick = page.getByRole('dialog', { name: 'Quel chauffeur a versé ?' });
  const first = pick.getByRole('button').filter({ hasNotText: '×' }).first();
  const driver = (await first.locator('strong').innerText()).trim();
  await first.click();
  const form = page.locator('.modal');
  await expect(form.getByText(driver).first()).toBeVisible();
  // Saisie (non comptée) : la référence Wave.
  const ref = form.getByLabel('Référence de la transaction');
  if (await ref.isVisible()) await ref.fill('WV-TEST-1');
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText(/Versement de .* enregistré/)).toBeVisible();
  await noOverflow(page);
  check();
});

test('adresses VTC : /vtc/contrats et /vtc/caisse, anciens liens redirigés, menu Chauffeurs actif', async ({ page }) => {
  const check = failOnErrors(page);
  await loginAs(page, 'admin', 'vtc');
  await page.goto('/vtc?vue=contrats');
  await expect(page).toHaveURL(/\/vtc\/contrats$/);
  await expect(page.getByRole('heading', { name: 'Contrats', exact: true, level: 1 })).toBeVisible();
  await expect(side(page).getByRole('link', { name: 'Chauffeurs' })).toHaveClass(/active/);
  await page.goto('/vtc?vue=caisse');
  await expect(page).toHaveURL(/\/vtc\/caisse$/);
  await expect(side(page).getByRole('link', { name: 'Versements' })).toHaveClass(/active/);
  // Masquer n'est pas interdire : la page des réservations reste ouverte par son adresse.
  await page.goto('/reservations');
  await expect(page.getByRole('heading', { name: 'Réservations', level: 1 })).toBeVisible();
  check();
});

test('Mes activités : la location revient en entier, puis se masque sans perte ; une activité au moins', async ({ page }) => {
  const check = failOnErrors(page);
  await loginAs(page, 'admin', 'vtc');
  await page.getByRole('link', { name: 'Ajouter une activité' }).click();
  await expect(page).toHaveURL(/\/parametres\/activites$/);
  await expect(page.getByText('Vos données sont conservées. Vous pouvez remettre cette activité à tout moment.', { exact: false })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/F CFA|FCFA|€/);
  const card = (name: string) => page.locator('.act-card', { hasText: name });
  // Toujours au moins une activité.
  await card('Chauffeurs VTC').getByRole('button', { name: 'Retirer du menu' }).click();
  await expect(page.getByRole('alert')).toContainText('Gardez au moins une activité');
  // Ajouter la location : réservations, clients, devis, demandes, tarifs et factures reviennent.
  await card('Location de véhicules').getByRole('button', { name: 'Afficher dans le menu' }).click();
  await expect(side(page).getByRole('link', { name: 'Réservations' })).toBeVisible();
  await expect(side(page).getByRole('link', { name: 'Clients' })).toBeVisible();
  await side(page).getByRole('link', { name: 'Réservations' }).click();
  const sub = page.getByRole('navigation', { name: 'Rubriques Réservations' });
  await expect(sub).toContainText('Devis');
  await expect(sub).toContainText('Demandes');
  await page.goto('/parametres/activites');
  await expect(card('Chauffeurs VTC')).toContainText('Principale');
  await card('Location de véhicules').getByRole('button', { name: 'Retirer du menu' }).click();
  await expect(side(page).getByRole('link', { name: 'Réservations' })).toHaveCount(0);
  // Données conservées : remises, elles sont toujours là.
  await card('Location de véhicules').getByRole('button', { name: 'Afficher dans le menu' }).click();
  await side(page).getByRole('link', { name: 'Réservations' }).click();
  await expect(page.getByRole('heading', { name: 'Réservations', level: 1 })).toBeVisible();
  await expect(page.locator('main table').first()).toBeVisible();
  check();
});

test('compte VTC, mécanicien : accueil atelier sans montants', async ({ page }) => {
  const check = failOnErrors(page);
  await loginAs(page, 'mecanicien', 'vtc');
  await expect(page.getByRole('heading', { name: 'Atelier' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/F CFA|FCFA|On vous doit|Enregistrer un versement/);
  check();
});

test('compte VTC, comptable et direction : le versement reste à portée', async ({ page }) => {
  for (const role of ['comptable', 'direction'] as const) {
    await loginAs(page, role, 'vtc');
    await expect(page.getByRole('button', { name: 'Enregistrer un versement' })).toBeVisible();
  }
});

test('compte VTC payé sans le module VTC : données visibles en lecture, réactivation proposée', async ({ page }) => {
  const check = failOnErrors(page);
  const until = new Date(Date.now() + 20 * 86400000).toISOString();
  await loginAs(page, 'admin', 'vtc', { trialEndsAt: new Date(Date.now() - 86400000).toISOString(), paidUntil: until, billingCycle: 'mensuel', vtcUntil: null });
  await expect(page.getByText('Le module VTC n’est plus actif.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Réactiver le module' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enregistrer un versement' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Pas encore versé' })).toBeVisible();
  check();
});

test('compte VTC en essai : guide VTC, sans tarifs ni première location', async ({ page }) => {
  const check = failOnErrors(page);
  await loginAs(page, 'admin', 'vtc', { contract: {} });
  const guide = page.locator('[data-tour="demarrer"]');
  await expect(guide).toBeVisible();
  const all = guide.getByRole('button', { name: 'Tout voir' });
  if (await all.isVisible().catch(() => false)) await all.click();
  await expect(guide).not.toContainText(/Vos tarifs|première location/);
  await expect(guide).toContainText(/Bien démarrer/);
  check();
});

test('démo publique : menu complet ; /demo?metier=vtc : menu VTC', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/demo');
  await expect(side(page).getByRole('link', { name: /^Réservations/ })).toBeVisible();
  await page.goto('/demo?metier=vtc');
  await expect(side(page).getByRole('link', { name: 'Versements' })).toBeVisible();
  await expect(side(page).getByRole('link', { name: /^Réservations/ })).toHaveCount(0);
  check();
});
