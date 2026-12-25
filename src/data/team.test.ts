import { describe, expect, it } from 'vitest';
import { DemoStore } from './demoStore';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('équipe (mode démo)', () => {
  it('invite, refuse les doublons et les adresses invalides, puis annule', async () => {
    const s = new DemoStore(memory());
    await s.signIn('dg@exemple.com', 'admin');
    const inv = await s.invite('  Nouvel.Agent@exemple.com ', 'agent');
    expect(inv.email).toBe('nouvel.agent@exemple.com');
    await expect(s.invite('nouvel.agent@exemple.com', 'comptable')).rejects.toThrow(/déjà en attente/);
    await expect(s.invite('awa.agent@exemple.com', 'agent')).rejects.toThrow(/déjà partie/);
    await expect(s.invite('pas-un-email', 'agent')).rejects.toThrow(/invalide/);
    await s.cancelInvitation(inv.id);
    expect(await s.listInvitations()).toHaveLength(0);
  });

  it("garde toujours un administrateur et n'autorise pas à se retirer soi-même", async () => {
    const s = new DemoStore(memory());
    await s.signIn('dg@exemple.com', 'admin');
    const me = (await s.session())!.userId;
    await expect(s.updateMemberRole(me, 'direction')).rejects.toThrow(/au moins un administrateur/);
    await expect(s.removeMember(me)).rejects.toThrow(/vous-même/);
    await s.updateMemberRole('u-agent', 'admin');
    await s.updateMemberRole(me, 'direction');
    expect((await s.session())!.role).toBe('direction');
  });

  it("l'invité rejoint l'équipe avec le profil de l'invitation", async () => {
    const s = new DemoStore(memory());
    await s.signIn('dg@exemple.com', 'admin');
    await s.invite('compta2@exemple.com', 'comptable');
    await s.signOut();
    await s.signUp('compta2@exemple.com', 'motdepasse', '', '');
    const sess = await s.session();
    expect(sess?.role).toBe('comptable');
    expect(sess?.org.name).toBe('Dakar Location Express');
  });
});

describe('démo publique', () => {
  it('efface l’ancienne démo gardée dans le navigateur et affiche le nom fictif', async () => {
    const mem = new Map<string, string>([['yoonfleet-demo-v1', JSON.stringify({ org: { name: 'ancien nom' } })]]);
    const s = new DemoStore({ getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    await s.signIn('dg@exemple.com', 'admin');
    expect((await s.session())?.org.name).toBe('Dakar Location Express');
    expect(mem.has('yoonfleet-demo-v1')).toBe(false);
  });
});
