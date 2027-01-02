import { expect, test } from '@playwright/test';
import { failOnErrors, login, pickClient } from './helpers';

const routes = [
  '/', '/planning', '/reservations', '/reservations/r-1', '/reservations/r-1/contrat', '/demandes', '/vehicules', '/vehicules/v-hiace',
  '/chauffeurs', '/maintenance', '/depenses', '/carburant', '/tarifs', '/clients', '/clients/c-sante', '/factures', '/rapports', '/parametres',
  '/equipe', '/journal', '/vtc', '/vtc/vtc-1', '/dossiers/g-1', '/planning/sorties', '/sorties', '/sorties/so-1', '/sorties/so-1/feuille', '/sorties/releves',
];

for (const role of ['admin', 'agent', 'comptable', 'mecanicien'] as const) {
  test(`toutes les pages s'ouvrent sans erreur (${role})`, async ({ page }) => {
    const check = failOnErrors(page);
    await login(page, role);
    for (const r of routes) {
      await page.goto(r);
      await expect(page.locator('main')).not.toBeEmpty();
      await expect(page.locator('body')).not.toContainText(/introuvable|Something went wrong/i);
    }
    check();
  });
}

test('la page publique de réservation fonctionne', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/r/demo-location');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByLabel('Passagers').fill('20');
  await expect(page.getByText('Trop petit').first()).toBeVisible();
  check();
});

test('transfert aéroport : demande en ligne avec le vol, puis réservation', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/r/demo-location');
  await page.getByLabel('C’est un trajet vers ou depuis l’aéroport').check();
  await page.getByLabel('Numéro de vol').fill('af 718');
  const at = new Date(Date.now() + 2 * 86400000);
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 11) + '14:30';
  await page.getByLabel('Heure d’arrivée du vol').fill(local);
  await expect(page.getByLabel('Prise en charge', { exact: true })).toHaveValue(local);
  await page.locator('.pub-cat-body:not([disabled])').first().click();
  await page.getByLabel('Nom et prénom').fill('Jean Voyageur');
  await page.getByLabel(/Téléphone/).fill('77 111 22 33');
  await page.getByRole('button', { name: 'Envoyer ma demande' }).click();
  await expect(page.getByRole('heading', { name: 'Demande envoyée' })).toBeVisible();

  await login(page, 'direction');
  // La démo garde les demandes dans le navigateur : la connexion a réinitialisé l'état, on refait la demande connecté.
  await page.goto('/reservations');
  await page.getByRole('button', { name: /Nouvelle réservation/ }).click();
  const m = page.locator('.modal');
  await m.getByLabel('C’est un trajet vers ou depuis l’aéroport').check();
  await m.getByLabel('Numéro de vol').fill('SN205');
  await m.getByLabel('Heure d’arrivée du vol').fill(local);
  await expect(m.getByLabel('Prise en charge', { exact: true })).toHaveValue(local);
  await m.getByLabel('Retour prévu').fill(local.slice(0, 11) + '17:30');
  await m.getByLabel('Véhicule').selectOption({ index: 1 });
  await pickClient(m, 'Aïssatou Diop');
  await m.getByRole('button', { name: 'Créer la réservation' }).click();
  await expect(page.getByText(/Vol SN205, arrivée prévue le/)).toBeVisible();
  check();
});

test('chauffeurs : planning de la semaine, absence et feuille de mission', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/chauffeurs?vue=planning');
  await expect(page.getByRole('tab', { name: 'Planning de la semaine' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Semaine suivante' }).click();
  await page.getByRole('button', { name: 'Semaine suivante' }).click();
  await expect(page.locator('.drv-absence').first()).toBeVisible();
  // Absence ajoutée depuis la fiche du chauffeur.
  await page.getByRole('button', { name: 'Modou Faye' }).click();
  const m = page.locator('.modal');
  await m.getByLabel('Motif').selectOption('maladie');
  await m.getByRole('button', { name: 'Ajouter l’absence' }).click();
  await expect(m.getByText(/Maladie du/)).toBeVisible();
  await m.getByRole('button', { name: 'Annuler' }).click();
  // Feuille de mission du transfert aéroport de demain.
  await page.goto('/reservations?vue=suivi');
  await expect(page.getByRole('link', { name: /Feuille de mission à Ibrahima/ })).toHaveAttribute('href', /wa\.me\/.*AF718/);
  check();
});

test('dossier de groupe : plusieurs véhicules, relevé et paiement global', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  // Dossier d'exemple : deux véhicules pour Mission Teranga Tours.
  await page.goto('/dossiers/g-1');
  await expect(page.getByRole('heading', { name: /Dossier DO-\d{4}-0001/ })).toBeVisible();
  await expect(page.locator('table.data tbody tr')).toHaveCount(2);
  await expect(page.getByText('Relevé de dossier')).toBeVisible();
  await page.getByRole('button', { name: 'Encaisser pour le dossier' }).click();
  const m = page.locator('.modal');
  await expect(m.getByText(/Répartition/)).toBeVisible();
  await m.getByLabel('Moyen de paiement').selectOption('wave');
  await m.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText(/encaissés sur 2 contrat/)).toBeVisible();

  // Nouvelle réservation à deux véhicules : un dossier est créé.
  await page.goto('/reservations?nouvelle=1');
  const f = page.locator('.modal');
  const start = new Date(Date.now() + 30 * 86400000);
  const end = new Date(Date.now() + 32 * 86400000);
  const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T09:00`;
  await f.getByLabel('Départ', { exact: true }).fill(local(start));
  await f.getByLabel('Retour prévu').fill(local(end));
  await f.getByLabel('Passagers').fill('6');
  await f.getByLabel('Véhicule').first().selectOption({ index: 1 });
  await f.getByRole('button', { name: '+ Ajouter un véhicule' }).click();
  await f.getByLabel(/^Véhicule 2/).selectOption({ index: 2 });
  await pickClient(f, 'ONG Santé Plus');
  await f.getByLabel('Nom du dossier (facultatif)').fill('Mission Kaolack');
  await f.getByRole('button', { name: /Créer le dossier \(2 véhicules\)/ }).click();
  await expect(page).toHaveURL(/\/dossiers\//);
  await expect(page.getByText('Mission Kaolack').first()).toBeVisible();
  await expect(page.locator('table.data tbody tr')).toHaveCount(2);
  check();
});

test('console Yoon Fleet : inscriptions à appeler et suivi', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/?connexion=1');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('input[type=email]').fill('tbg@yoonfleet.com');
  await page.locator('input[type=text]').fill('admin');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Console Yoon Fleet' }).click();
  await expect(page.getByRole('heading', { name: 'Inscriptions et essais' })).toBeVisible();
  const first = page.locator('table.data tbody tr').first();
  await expect(first).toContainText('Dakar Auto Location');
  await expect(first.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me\/221/);
  await first.getByRole('button', { name: 'Noter l’appel' }).click();
  await page.locator('.modal').getByLabel('Note').fill('8 véhicules, saisis ensemble.');
  await page.locator('.modal').getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Suivi enregistré')).toBeVisible();
  await page.getByRole('button', { name: 'Toutes les inscriptions' }).click();
  await expect(page.getByText('8 véhicules, saisis ensemble.')).toBeVisible();
  // Messages WhatsApp d'accueil : le message est prêt, l'envoi est noté et l'inscrit sort de la liste.
  await page.getByRole('button', { name: /À relancer sur WhatsApp/ }).click();
  const item = page.locator('.wa-item').filter({ hasText: 'Conakry Auto Services' });
  await expect(item).toContainText('Bienvenue');
  const link = item.getByRole('link', { name: 'Envoyer sur WhatsApp' });
  await expect(link).toHaveAttribute('href', /wa\.me\/224/);
  await link.evaluate((a) => a.removeAttribute('target'));
  await link.evaluate((a) => a.addEventListener('click', (e) => e.preventDefault()));
  await link.click();
  await expect(page.getByText('Bienvenue notée pour Conakry Auto Services.')).toBeVisible();
  await expect(page.locator('.wa-item').filter({ hasText: 'Conakry Auto Services' })).toHaveCount(0);
  check();
});

test('la page d’accueil mène au parcours d’essai, en gardant la campagne', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/?utm_source=facebook&utm_campaign=lancement');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Votre flotte, sur la bonne route.');
  await expect(page.getByText('Pour les agences de location, les propriétaires de VTC, les entreprises et ONG, et les agences de tourisme.')).toBeVisible();
  await expect(page.locator('#fonctions .lp-card')).toHaveCount(4);
  await expect(page.locator('#tourisme .lp-card')).toHaveCount(4);
  await expect(page.locator('#vtc .lp-card')).toHaveCount(4);
  await expect(page.locator('#entreprises .lp-card')).toHaveCount(4);
  await expect(page.locator('#entreprises').getByRole('link', { name: 'Essayer pour mon entreprise' })).toHaveAttribute('href', '/essai?activite=interne');
  await expect(page.locator('.lp-start li a')).toHaveCount(4);
  await expect(page.getByText('Saisie par photo ou vocal')).toHaveCount(0);
  await page.goto('/vtc');
  await expect(page.getByRole('heading', { name: 'Vos chauffeurs versent, vous le voyez.' })).toBeInViewport();
  await page.goto('/tourisme');
  await expect(page.getByRole('heading', { name: 'Vos excursions et navettes, remplies et facturées.' })).toBeInViewport();
  await page.goto('/?utm_source=facebook&utm_campaign=lancement');
  await page.getByRole('link', { name: 'Essayer gratuitement 20 jours' }).click();
  await expect(page).toHaveURL(/\/essai$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Essai gratuit, votre activité');
  expect(await page.evaluate(() => sessionStorage.getItem('yoonfleet-utm'))).toBe('facebook|lancement');
  // Ancien lien des publicités : redirigé, campagne gardée, activité « entreprise » reprise.
  await page.goto('/?essai=1&mode=entreprise&utm_source=meta&utm_campaign=noel');
  await expect(page).toHaveURL(/\/essai\?(?=.*utm_source=meta)(?=.*activite=interne)/);
  await expect(page.getByRole('radio', { name: /Flotte d’entreprise/ })).toBeChecked();
  check();
});

test('parcours d’essai : erreurs sous chaque champ, retour sans perte, indicatif du pays', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/essai');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/essai?activite=vtc');
  await expect(page.getByRole('radio', { name: /Véhicules VTC/ })).toBeChecked();
  await expect(page.getByText('Le métier Chauffeurs VTC est compris pendant l’essai.')).toBeVisible();
  // Page publique : aucun prix.
  await expect(page.getByText(/FCFA/)).toHaveCount(0);
  // Pays inconnu : jamais le Sénégal d'office.
  await expect(page.getByLabel('Pays')).toHaveValue('');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page.getByText('Choisissez votre pays.')).toBeVisible();
  await page.getByLabel('Pays').selectOption('CI');
  await expect(page.getByText(/Vos tarifs, contrats et factures seront en Franc CFA d’Afrique de l’Ouest/)).toBeVisible();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await expect(page).toHaveURL(/\/essai\/coordonnees/);
  await expect(page.getByText('+225')).toBeVisible();
  await page.getByRole('button', { name: 'Créer mon espace' }).click();
  await expect(page.getByText('Indiquez le nom de votre entreprise.')).toBeVisible();
  await expect(page.getByText('Ce numéro semble incomplet. Vérifiez les chiffres.')).toBeVisible();
  await expect(page.getByText('Écrivez l’adresse en entier, par exemple nom@gmail.com.')).toBeVisible();
  await expect(page.getByText('Il manque des caractères : 8 au minimum.')).toBeVisible();
  await expect(page.getByLabel('Nom de votre entreprise')).toBeFocused();
  await page.getByLabel('Nom de votre entreprise').fill('Abidjan Drive');
  await page.getByRole('textbox', { name: /Numéro WhatsApp/ }).fill('07 01 02 03 04');
  // Bouton retour du téléphone : l'étape 1 revient avec le choix, puis la saisie est toujours là.
  await page.goBack();
  await expect(page.getByLabel('Pays')).toHaveValue('CI');
  await page.goForward();
  await expect(page.getByLabel('Nom de votre entreprise')).toHaveValue('Abidjan Drive');
  await expect(page.getByRole('textbox', { name: /Numéro WhatsApp/ })).toHaveValue('07 01 02 03 04');
  await page.getByLabel('E-mail').fill('awa@abidjandrive.ci');
  await page.getByLabel('Mot de passe').fill('motdepasse');
  await page.getByRole('button', { name: 'Afficher' }).click();
  await expect(page.getByLabel('Mot de passe')).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Créer mon espace' }).click();
  // Démo, sans confirmation par e-mail : l'espace créé s'ouvre directement.
  await expect(page.getByRole('heading', { name: 'Votre espace est prêt' })).toBeVisible();
  await expect(page.getByText(/Le métier Chauffeurs VTC est compris pendant l’essai/)).toBeVisible();
  await page.getByLabel('Immatriculation').fill('ab-123-cd');
  await page.getByLabel('Marque').fill('Toyota');
  await page.getByLabel('Modèle').fill('Corolla');
  await page.getByRole('button', { name: 'Ajouter ce véhicule' }).click();
  await expect(page).toHaveURL(/\/vehicules\?v=nouveau/);
  await expect(page.getByLabel('Immatriculation')).toHaveValue('AB-123-CD');
  await expect(page.getByLabel('Marque')).toHaveValue('Toyota');
  await expect(page.getByLabel('Kilométrage', { exact: true })).toBeVisible();
  check();
});

test('un loueur guinéen : devise déduite du pays, abonnement en GNF, réglé avec le conseiller', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/essai');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/essai?activite=location');
  await page.getByLabel('Pays').selectOption('GN');
  await expect(page.getByText(/seront en Franc guinéen \(GNF\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByLabel('Nom de votre entreprise').fill('Conakry Auto');
  await page.getByRole('textbox', { name: /Numéro WhatsApp/ }).fill('622 45 67 89');
  await page.getByLabel('E-mail').fill('mamadou@conakryauto.gn');
  await page.getByLabel('Mot de passe').fill('motdepasse');
  await page.getByRole('button', { name: 'Créer mon espace' }).click();
  await page.getByRole('button', { name: 'Plus tard, voir mon espace' }).click();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.goto('/abonnement');
  await expect(page.getByText(/55.000.GNF HT par véhicule et par mois/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Envoyer une demande d’activation' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Payer/ })).toHaveCount(0);
  await expect(page.getByText(/FCFA/)).toHaveCount(0);
  // Lot 3 : devise affichée dans Paramètres ; l'espace de démo a déjà des opérations, elle est donc fixée.
  await page.goto('/parametres');
  await expect(page.getByText('Devise : GNF')).toBeVisible();
  await expect(page.getByText('Devise fixée depuis votre première opération.')).toBeVisible();
  check();
});

test('console : l’équipe active un abonnement payé au conseiller', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/?connexion=1');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('input[type=email]').fill('tbg@yoonfleet.com');
  await page.locator('input[type=text]').fill('admin');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Console Yoon Fleet' }).click();
  const row = page.locator('table.data tbody tr', { hasText: 'Conakry Auto Services' });
  await expect(row).toContainText('GN · GNF');
  await row.getByRole('button', { name: 'Abonnement' }).click();
  const m = page.locator('.modal');
  // Jamais de durée d'un mois ; tarif par client réservé au compte contact@yoonfleet.com.
  await expect(m.getByLabel('Durée').locator('option')).toHaveText(['12 mois', '6 mois']);
  await expect(m.getByRole('button', { name: 'Tarif du client' })).toHaveCount(0);
  await m.getByRole('button', { name: 'Paiement reçu' }).click();
  await m.getByLabel('Paiement reçu').fill('1 800 000 GNF par Orange Money, réf. OM123');
  await m.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByText('Abonnement activé')).toBeVisible();
  await page.getByRole('button', { name: 'Toutes les inscriptions' }).click();
  await expect(page.locator('table.data tbody tr', { hasText: 'Conakry Auto Services' })).toContainText('Payant');
  check();
});

test('avis : le loueur répond en une minute, l’équipe le lit dans la console', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page);
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Donner mon avis' }).click();
  const m = page.locator('.modal');
  await m.getByRole('radio', { name: '4 Satisfait' }).click();
  await m.getByRole('radio', { name: 'Très déçu' }).click();
  await m.getByRole('radio', { name: '9', exact: true }).click();
  await m.getByLabel(/Ce qui vous manque/).fill('Un rappel WhatsApp la veille du retour.');
  await m.getByRole('button', { name: 'Envoyer mon avis' }).click();
  await expect(page.getByText('Merci ! Votre avis est arrivé')).toBeVisible();
  // L'équipe Yoon Fleet le voit dans la console.
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Se déconnecter' }).click();
  await page.locator('input[type=email]').fill('tbg@yoonfleet.com');
  await page.locator('input[type=text]').fill('admin');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await page.getByRole('button', { name: 'Mon compte' }).click();
  await page.getByRole('menuitem', { name: 'Console Yoon Fleet' }).click();
  const avis = page.locator('section', { has: page.getByRole('heading', { name: 'Avis des loueurs' }) });
  await expect(avis).toContainText('Un rappel WhatsApp la veille du retour.');
  await expect(avis).toContainText('Très déçu');
  await expect(avis).toContainText('4/5');
  await expect(avis.getByRole('button', { name: /Fonction demandée/ })).toBeVisible();
  await avis.getByRole('button', { name: /Fonction demandée/ }).click();
  await expect(avis.locator('tbody tr')).toHaveCount(2);
  check();
});

test('compte de l’équipe Yoon Fleet sans entreprise : directement la console, rien d’autre', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/?connexion=1');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('input[type=email]').fill('console@yoonfleet.com');
  await page.locator('input[type=text]').fill('x');
  await page.getByRole('button', { name: 'Se connecter' }).last().click();
  await expect(page.getByText('Console équipe')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Avis des loueurs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Planning' })).toHaveCount(0);
  // Rechargée, la page reste sur la console.
  await page.reload();
  await expect(page.getByText('Console équipe')).toBeVisible();
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.locator('input[type=email]')).toBeVisible();
  check();
});

test('carburant : consommation anormale signalée, plein payé avec la carte du véhicule', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/carburant');
  await expect(page.getByRole('heading', { name: 'Carburant', level: 1 })).toBeVisible();
  // Données d'exemple relatives à aujourd'hui : en début de mois, « Ce mois » est presque vide.
  await page.getByRole('group', { name: 'Période' }).getByRole('button', { name: '3 derniers mois' }).click();
  const toCheck = page.locator('section', { has: page.getByRole('heading', { name: 'À vérifier' }) });
  await expect(toCheck).toContainText('Consommation en hausse');
  await expect(toCheck).toContainText('DK-2210-AB');
  await expect(toCheck).toContainText('d\'habitude');
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Cartes carburant' }) })).toContainText('TotalEnergies ···· 4821');

  // Nouvelle carte : le numéro complet est refusé.
  await page.getByRole('button', { name: 'Ajouter une carte' }).click();
  await page.getByLabel('Fournisseur').fill('Shell');
  await page.getByLabel('4 derniers chiffres').fill('9988');
  await page.getByRole('combobox', { name: 'Véhicule (facultatif)' }).selectOption('v-dzire');
  await page.getByRole('dialog').getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Shell ···· 9988')).toBeVisible();

  // Plein du Hiace : la carte du véhicule est proposée d'office, le prix au litre est calculé.
  await page.getByRole('button', { name: 'Enregistrer un plein' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Véhicule', exact: true }).selectOption('v-hiace');
  await expect(dialog.getByRole('combobox', { name: 'Paiement' })).toHaveValue('carte_carburant');
  await expect(dialog.getByRole('combobox', { name: 'Carte utilisée' })).toHaveValue('fc-2');
  await dialog.getByLabel(/^Montant/).fill('40000');
  await dialog.getByLabel('Litres').fill('50');
  await expect(dialog.getByText(/^800\s\S+ le litre$/)).toBeVisible();
  await dialog.getByLabel('Kilométrage au compteur').fill('88600');
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Dépense ajoutée')).toBeVisible();
  check();
});

test('pneus : un changement saisi en dépense remet à zéro le suivi des pneus', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/maintenance');
  await expect(page.locator('main')).toContainText('Pneus');
  await page.goto('/depenses');
  await page.getByRole('button', { name: 'Ajouter une dépense' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Véhicule', exact: true }).selectOption('v-hilux');
  await dialog.getByRole('combobox', { name: 'Type' }).selectOption('pneus');
  await dialog.getByLabel(/^Montant/).fill('320000');
  await dialog.getByLabel(/^Kilométrage/).fill('61200');
  await expect(dialog.getByLabel(/remettre à zéro le suivi « Pneus »/)).toBeChecked();
  await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Dépense ajoutée')).toBeVisible();
  const plan = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('maintenance_plans'))!)!);
    return st.db.maintenance_plans.find((p: { id: string }) => p.id === 'pl-5');
  });
  expect(plan.lastKm).toBe(61200);
  check();
});

test('carburant : import d’un relevé de cartes, puis justificatif joint à une dépense', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'admin');
  await page.goto('/carburant');
  await page.getByRole('button', { name: 'Importer un relevé' }).click();
  const csv = [
    'Relevé TotalEnergies;;;;;',
    'Date transaction;N° carte;Produit;Quantité;Montant TTC;N° transaction',
    '01/12/2026 08:30;**** 4821;Gasoil;40,5;31 000;T-100',
    '01/12/2026 09:00;**** 4821;Lavage;;3 000;T-101',
    '02/12/2026;**** 9999;Gasoil;20;15 000;T-102',
  ].join('\n');
  await page.locator('input[type=file][accept=".xlsx,.csv"]').setInputFiles({ name: 'releve.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf-8') });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 plein prêt à importer');
  await expect(dialog).toContainText('1 ligne(s) à corriger');
  await expect(dialog).toContainText('···· 9999');
  await dialog.getByRole('button', { name: 'Importer 1 plein' }).click();
  await expect(page.getByText('1 plein importé')).toBeVisible();

  // Le même relevé une seconde fois : rien n'est doublé.
  await page.getByRole('button', { name: 'Importer un relevé' }).click();
  await page.locator('input[type=file][accept=".xlsx,.csv"]').setInputFiles({ name: 'releve.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf-8') });
  await expect(page.getByRole('dialog')).toContainText('0 plein prêt à importer');
  await page.getByRole('dialog').getByRole('button', { name: 'Fermer', exact: true }).click();

  // Justificatif : photo du ticket jointe à un plein.
  await page.getByRole('button', { name: 'Enregistrer un plein' }).click();
  const d2 = page.getByRole('dialog');
  await d2.getByRole('combobox', { name: 'Véhicule', exact: true }).selectOption('v-hiace');
  await d2.getByLabel(/^Montant/).fill('20000');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  await d2.getByLabel('Justificatif').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: png });
  await expect(d2.getByRole('img', { name: 'Justificatif' })).toBeVisible();
  await d2.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Dépense ajoutée')).toBeVisible();
  await page.goto('/depenses');
  await expect(page.locator('table.data').getByText('Justificatif').first()).toBeVisible();
  check();
});

test('lien « mot de passe oublié » des e-mails : réinitialisation ouverte, adresse pré-remplie', async ({ page }) => {
  await page.goto('/?oubli=1&email=coura%40exemple.com');
  await expect(page.getByRole('heading', { name: 'Mot de passe oublié' })).toBeVisible();
  await expect(page.locator('input[type=email]')).toHaveValue('coura@exemple.com');
});

test('menu du haut de la page d’accueil : menus déroulants par métier, fonction, usage et pays', async ({ page }) => {
  const check = failOnErrors(page);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Menu principal' });
  await nav.getByRole('button', { name: 'Fonctionnalités' }).click();
  await expect(nav.getByRole('button', { name: 'Fonctionnalités' })).toHaveAttribute('aria-expanded', 'true');
  await nav.getByRole('link', { name: 'Carburant et anomalies' }).click();
  await expect(page).toHaveURL(/#f-controle$/);
  await expect(page.locator('#f-controle')).toBeInViewport();
  await nav.getByRole('button', { name: 'Solutions' }).click();
  await nav.getByRole('link', { name: /Propriétaires de VTC/ }).click();
  await expect(page.getByRole('heading', { name: 'Vos chauffeurs versent, vous le voyez.' })).toBeInViewport();
  await expect(page.locator('a[href^="/demo"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Ouvrir le menu' }).click();
  await page.locator('.lp-drawer summary', { hasText: 'Usages' }).click();
  await page.locator('.lp-drawer').getByRole('link', { name: 'Rendre compte à un bailleur' }).click();
  await expect(page.locator('#u-bailleur')).toBeInViewport();
  check();
});
