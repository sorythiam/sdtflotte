import { expect, test, type Locator, type Page } from '@playwright/test';
import { failOnErrors, field, login } from './helpers';

async function sign(page: Page, canvas: Locator) {
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 20, { steps: 6 });
  await page.mouse.move(b.x + b.width - 20, b.y + b.height - 20, { steps: 6 });
  await page.mouse.up();
}

test('VTC : deuxième chauffeur de nuit sur le même véhicule', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc?vue=contrats');
  await page.getByRole('button', { name: 'Nouveau contrat VTC' }).click();
  const m = page.getByRole('dialog');
  await field(m, 'Véhicule').selectOption('v-celerio');
  const shift = field(m, 'Équipe');
  await expect(shift.locator('option', { hasText: 'Équipe de jour' })).toHaveAttribute('disabled', '');
  await expect(m.getByText(/Déjà sur ce véhicule : Modou Faye \(jour\)/)).toBeVisible();
  await shift.selectOption('nuit');
  await field(m, 'Chauffeur').selectOption({ label: 'Cheikh Ndour' });
  await m.getByRole('button', { name: 'Créer le contrat' }).click();
  await expect(page.getByRole('heading', { name: 'Cheikh Ndour' })).toBeVisible();
  await expect(page.getByText('Partage le véhicule avec')).toContainText('Modou Faye');
  await expect(page.getByText(/équipe de nuit/).first()).toBeVisible();
  check();
});

test('VTC : contrat écrit avec garant, signé à l’écran', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc/vtc-2');
  await page.getByRole('link', { name: 'Contrat écrit' }).click();
  const paper = page.locator('article.paper');
  await expect(paper).toContainText('location-vente');
  await expect(paper).toContainText('Oumar Diallo');
  await expect(paper).toContainText('Article 1 – Objet');
  await page.getByRole('button', { name: 'Faire signer à l’écran' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Enregistrer les signatures' }).click();
  await expect(dlg.getByText(/signature de Pape Diallo est obligatoire/)).toBeVisible();
  const pads = dlg.locator('canvas.signature-pad');
  await sign(page, pads.nth(0));
  await sign(page, pads.nth(1));
  await dlg.getByRole('button', { name: 'Enregistrer les signatures' }).click();
  await expect(page.getByText(/^Signé le/)).toBeVisible();
  await expect(paper.locator('img.ct-sig-img')).toHaveCount(2);
  check();
});

test('VTC : propriétaire investisseur, relevé et reversement', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc');
  await page.getByRole('link', { name: /^Propriétaires/ }).click();
  await page.getByRole('link', { name: /Mamadou Ba/ }).click();
  await expect(page.getByRole('heading', { name: 'Mamadou Ba' })).toBeVisible();
  const table = page.locator('table.data').first();
  await expect(table).toContainText('DK-7301-BF');
  await expect(page.getByRole('link', { name: 'Envoyer le relevé sur WhatsApp' })).toHaveAttribute('href', /wa\.me\/221775006070.*Net/);
  await page.getByRole('button', { name: 'Mois dernier' }).click();
  await page.getByRole('button', { name: 'Noter un reversement' }).click();
  const dlg = page.getByRole('dialog');
  await field(dlg, 'Montant').fill('50000');
  await dlg.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Reversement noté')).toBeVisible();
  await expect(page.locator('table.data').nth(1)).toContainText(/50.000/);

  // Un nouveau propriétaire au forfait, avec un véhicule rattaché
  await page.goto('/vtc/proprietaires');
  await page.getByRole('button', { name: 'Ajouter un propriétaire' }).click();
  const f = page.getByRole('dialog');
  await field(f, 'Nom').fill('Aïssatou Sow');
  await f.getByLabel('Un forfait par véhicule et par mois').check();
  await f.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.getByRole('heading', { name: 'Aïssatou Sow' })).toBeVisible();
  await expect(page.getByText(/25.000.*par véhicule et par mois/).first()).toBeVisible();
  await field(page, 'Rattacher un véhicule').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Rattacher' }).click();
  await expect(page.getByText('Véhicule rattaché')).toBeVisible();
  await expect(page.locator('table.data').first().locator('tbody tr')).toHaveCount(1);
  check();
});

test('VTC : import d’un relevé Wave rapproché par numéro', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc?vue=contrats');
  await page.getByRole('button', { name: 'Importer un relevé Wave / OM' }).click();
  const dlg = page.getByRole('dialog');
  const csv = [
    'Date;Type;Montant;Numéro;Nom;ID de transaction',
    '22/12/2026 07:40;Paiement reçu;15 000;77 655 12 90;MODOU FAYE;E2E-W1',
    '22/12/2026 08:10;Paiement reçu;18000;+221 70 111 22 33;INCONNU;E2E-W2',
    '22/12/2026 09:00;Retrait;5000;77 655 12 90;;E2E-W3',
  ].join('\n');
  await dlg.locator('input[type=file]').setInputFiles({ name: 'releve-wave.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await expect(dlg.getByText(/2 paiement\(s\) reçu\(s\) · 1 reconnu\(s\) · 1 numéro\(s\) inconnu\(s\)/)).toBeVisible();
  await expect(dlg.getByText(/1 ligne\(s\) ignorée\(s\)/)).toBeVisible();
  // Le numéro inconnu est celui d'un proche : rattaché à la main à Pape Diallo.
  await dlg.getByLabel(/Chauffeur pour la ligne 3/).selectOption('vtc-2');
  await dlg.getByRole('button', { name: /Enregistrer 2 versements · 33 000/ }).click();
  await expect(page.getByText('2 versements enregistrés')).toBeVisible();

  // Le même relevé une deuxième fois : tout est déjà enregistré.
  await page.getByRole('button', { name: 'Importer un relevé Wave / OM' }).click();
  const again = page.getByRole('dialog');
  await again.locator('input[type=file]').setInputFiles({ name: 'releve-wave.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await expect(again.getByText(/2 déjà enregistré\(s\)/)).toBeVisible();
  await expect(again.getByRole('button', { name: /Enregistrer 0 versement/ })).toBeDisabled();
  check();
});

test('dossier du chauffeur et papiers de transport', async ({ page }) => {
  const check = failOnErrors(page);
  await login(page, 'direction');
  await page.goto('/vtc/vtc-1');
  await expect(page.getByText(/Dossier incomplet/)).toBeVisible();
  await page.getByRole('link', { name: 'Compléter' }).click();
  await expect(page.getByRole('heading', { name: 'Modou Faye' })).toBeVisible();
  await field(page, 'Nom du garant').fill('Aliou Faye');
  await page.locator('label.field', { hasText: /^Téléphone/ }).nth(2).locator('input').fill('+221 77 999 88 77');
  await page.getByRole('button', { name: 'Enregistrer le dossier' }).click();
  await expect(page.getByText('Dossier enregistré')).toBeVisible();
  await expect(page.getByText(/À compléter/)).not.toContainText('garant');

  // Le dossier de Pape Diallo (garant connu) est repris dans le contrat
  await page.goto('/chauffeurs');
  await page.getByRole('link', { name: 'Pape Diallo' }).click();
  await expect(field(page, 'Nom du garant')).toHaveValue('Oumar Diallo');

  // Licence de transport : affichée sur la fiche et en alerte (expire dans 12 jours)
  await page.goto('/vehicules');
  await page.getByText('DK-7301-BF').locator('visible=true').first().click();
  await expect(page.getByText('Licence de transport')).toBeVisible();
  await expect(page.getByText('LT-DK-2291')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText(/Licence de transport à renouveler/)).toBeVisible();
  check();
});
