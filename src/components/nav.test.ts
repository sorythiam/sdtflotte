import { describe, expect, it } from 'vitest';
import { EXPENSE_SUBTABS, sectionOf, SECTIONS, visibleTabs } from './nav';

describe('menu', () => {
  it('rattache chaque adresse à sa section', () => {
    expect(sectionOf('/').key).toBe('home');
    expect(sectionOf('/alertes').key).toBe('home');
    expect(sectionOf('/reservations/r-1/contrat').key).toBe('reservations');
    expect(sectionOf('/demandes').key).toBe('reservations');
    expect(sectionOf('/depenses').key).toBe('fleet');
    expect(sectionOf('/factures/abc').key).toBe('finances');
    expect(sectionOf('/equipe').key).toBe('settings');
    expect(sectionOf('/inconnue').key).toBe('home');
  });
  it('montre les onglets selon le profil', () => {
    const fin = SECTIONS.find((s) => s.key === 'finances')!;
    expect(visibleTabs(fin, 'agent').map((t) => t.label)).toEqual(['Factures', 'Contrôle', 'Bilan carbone']);
    expect(visibleTabs(fin, 'comptable').map((t) => t.label)).toEqual(['Factures', 'Rapports', 'Rentabilité', 'Contrôle', 'Bilan carbone']);
    expect(visibleTabs(fin, 'mecanicien')).toEqual([]);
    expect(visibleTabs(fin, 'admin')).toHaveLength(5);
  });
  it('flotte en 4 onglets ; carburant et amendes sous Dépenses, tarifs dans Paramètres, mêmes droits', () => {
    const fleet = SECTIONS.find((s) => s.key === 'fleet')!;
    expect(visibleTabs(fleet, 'admin').map((t) => t.label)).toEqual(['Véhicules', 'Chauffeurs', 'Entretiens', 'Dépenses']);
    expect(sectionOf('/carburant').key).toBe('fleet');
    expect(sectionOf('/amendes').key).toBe('fleet');
    expect(sectionOf('/controle').key).toBe('finances');
    expect(sectionOf('/carbone').key).toBe('finances');
    expect(sectionOf('/tarifs').key).toBe('settings');
    const sub = (role: Parameters<typeof visibleTabs>[1]) => visibleTabs({ ...fleet, tabs: EXPENSE_SUBTABS }, role).map((t) => t.to);
    expect(sub('mecanicien')).toEqual(['/depenses', '/carburant']);
    expect(sub('agent')).toEqual(['/depenses', '/carburant', '/amendes']);
    const settings = SECTIONS.find((s) => s.key === 'settings')!;
    expect(visibleTabs(settings, 'mecanicien').map((t) => t.to)).toContain('/tarifs');
    // Flotte interne : Contrôle reste visible dans Finances pour l'agent et la direction.
    expect(visibleTabs(SECTIONS.find((s) => s.key === 'finances')!, 'agent', 'interne').map((t) => t.to)).toEqual(['/controle', '/carbone']);
  });
  it('garde neuf sections, dont Demandes pour la flotte interne', () => {
    expect(SECTIONS.map((s) => s.label)).toEqual(['Accueil', 'Planning', 'Réservations', 'Demandes', 'Flotte', 'Clients', 'Finances', 'Chauffeurs VTC', 'Paramètres']);
    expect(sectionOf('/vtc/abc').key).toBe('vtc');
  });
  it('flotte interne : masque la location, ouvre les demandes ; l’employé ne voit que ses demandes', () => {
    const visible = (role: Parameters<typeof visibleTabs>[1], mode: 'location' | 'interne') =>
      SECTIONS.flatMap((s) => visibleTabs(s, role, mode).map((t) => t.to));
    const loc = visible('direction', 'location');
    expect(loc).toContain('/reservations');
    expect(loc).not.toContain('/flotte/demandes');
    const int = visible('direction', 'interne');
    expect(int).toEqual(expect.arrayContaining(['/', '/planning', '/flotte/demandes', '/flotte/carnet', '/vehicules', '/depenses', '/controle', '/services']));
    for (const p of ['/reservations', '/clients', '/factures', '/tarifs', '/vtc', '/sorties', '/devis']) expect(int).not.toContain(p);
    expect(visible('employe', 'interne')).toEqual(['/', '/flotte/demandes']);
  });
});
