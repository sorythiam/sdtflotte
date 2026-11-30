import { lazy, Suspense } from 'react';
import { Logo } from '../components/ui';
import { useData } from '../state/DataContext';

const PlatformConsole = lazy(() => import('./PlatformConsole').then((m) => ({ default: m.PlatformConsole })));

/** Espace de l'équipe Yoon Fleet : la console seule, sans les écrans d'une entreprise de location. */
export function StaffConsole() {
  const { store, staffEmail, setStaffEmail } = useData();

  async function logout() {
    await store.signOut();
    setStaffEmail(null);
    window.location.assign('/?connexion=1');
  }

  return (
    <div className="staff-shell">
      <header className="staff-head">
        <span className="brand">
          <Logo size={30} />
          <span className="brand-word">yoon <span style={{ color: 'var(--ocre)' }}>fleet</span></span>
          <span className="staff-tag">Console équipe</span>
        </span>
        <span className="row" style={{ gap: 12 }}>
          <span className="small staff-mail">{staffEmail}</span>
          <button type="button" className="btn btn-sm" onClick={logout}>Se déconnecter</button>
        </span>
      </header>
      <main className="main" id="contenu">
        <Suspense fallback={<div className="page-loading" role="status" aria-label="Chargement" />}>
          <PlatformConsole />
        </Suspense>
      </main>
    </div>
  );
}
