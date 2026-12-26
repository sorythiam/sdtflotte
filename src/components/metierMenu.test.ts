import { describe, expect, it } from 'vitest';
import { activitesVisibles, metierPrincipal, metiersEnCours } from '../domain/metiers';
import { bottomKeys, menuSections, sectionOf, SECTIONS, visibleTabs } from './nav';

const NOW = new Date('2026-12-26T10:00:00Z');
const empty = { reservations: [], vtc_contracts: [], departures: [] };
const tabs = (secs: ReturnType<typeof menuSections>) => secs.flatMap((s) => visibleTabs(s, 'admin').map((t) => t.to));

describe('menu par métier', () => {
  it('compte sans métier (SDT) : exactement le menu d’avant', () => {
    const v = activitesVisibles({ activites: [], fleetMode: 'location' }, empty, NOW);
    expect(v).toBeNull();
    expect(menuSections(v, metierPrincipal({ activite: null, activites: [] }, v))).toBe(SECTIONS);
    expect(bottomKeys(null)).toEqual(['home', 'planning', 'reservations', 'missions', 'fleet']);
  });
  it('flotte interne : inchangée', () => {
    expect(activitesVisibles({ activites: ['vtc'], fleetMode: 'interne' }, empty, NOW)).toBeNull();
  });
  it('compte VTC seul : versements, chauffeurs, flotte ; rien de la location', () => {
    const v = activitesVisibles({ activites: ['vtc'], fleetMode: 'location' }, empty, NOW)!;
    const p = metierPrincipal({ activite: 'vtc', activites: ['vtc'] }, v);
    expect(p).toBe('vtc');
    const secs = menuSections(v, p);
    expect(secs.map((s) => s.label)).toEqual(['Accueil', 'Versements', 'Chauffeurs', 'Flotte', 'Finances', 'Paramètres']);
    const all = tabs(secs);
    for (const hidden of ['/reservations', '/clients', '/devis', '/demandes', '/sorties', '/tarifs', '/factures']) expect(all).not.toContain(hidden);
    for (const kept of ['/vtc', '/vtc/caisse', '/vtc/contrats', '/chauffeurs', '/vtc/proprietaires', '/vehicules', '/maintenance', '/depenses', '/planning', '/rentabilite', '/controle', '/carbone']) expect(all).toContain(kept);
    expect(bottomKeys('vtc')).toEqual(['home', 'versements', 'vtcdrivers', 'fleet']);
    expect(sectionOf('/vtc/contrats', secs).key).toBe('vtcdrivers');
    expect(sectionOf('/vtc/abc', secs).key).toBe('vtcdrivers');
    expect(sectionOf('/vtc/caisse', secs).key).toBe('versements');
    expect(sectionOf('/vtc', secs).key).toBe('versements');
    expect(sectionOf('/chauffeurs', secs).key).toBe('vtcdrivers');
  });
  it('un métier avec des opérations en cours reste affiché', () => {
    const data = { ...empty, reservations: [{ status: 'en_cours' }] };
    expect(metiersEnCours(data, NOW)).toEqual(['location']);
    const v = activitesVisibles({ activites: ['vtc'], fleetMode: 'location' }, data, NOW)!;
    expect([...v].sort()).toEqual(['location', 'vtc']);
    expect(metierPrincipal({ activite: 'vtc', activites: ['vtc'] }, v)).toBe('vtc');
    expect(tabs(menuSections(v, 'vtc'))).toContain('/reservations');
    // Démo par métier : les données d'exemple des autres métiers n'élargissent pas le menu.
    expect([...activitesVisibles({ activites: ['vtc'], fleetMode: 'location', demoMetier: true }, data, NOW)!]).toEqual(['vtc']);
  });
  it('compte location : pas de VTC ni d’excursions', () => {
    const v = activitesVisibles({ activites: ['location'], fleetMode: 'location' }, empty, NOW)!;
    const all = tabs(menuSections(v, 'location'));
    expect(all).toContain('/reservations');
    expect(all).toContain('/tarifs');
    expect(all).not.toContain('/vtc');
    expect(all).not.toContain('/sorties');
  });
  it('VTC + location : la location revient en entier', () => {
    const v = activitesVisibles({ activites: ['vtc', 'location'], fleetMode: 'location' }, empty, NOW)!;
    const all = tabs(menuSections(v, 'vtc'));
    for (const t of ['/reservations', '/clients', '/devis', '/demandes', '/tarifs', '/factures']) expect(all).toContain(t);
  });
});
