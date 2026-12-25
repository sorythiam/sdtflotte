import { NavLink } from 'react-router-dom';
import { EXPENSE_SUBTABS, visibleTabs } from './nav';
import { useData } from '../state/DataContext';

/** Sous-rubriques de Dépenses : toutes les dépenses, carburant, amendes (mêmes droits qu'avant). */
export function ExpenseTabs() {
  const { session } = useData();
  if (!session) return null;
  const tabs = visibleTabs({ key: 'fleet', label: 'Dépenses', icon: null, tabs: EXPENSE_SUBTABS }, session.role, session.org.fleetMode ?? 'location');
  if (tabs.length < 2) return null;
  return (
    <nav className="subtabs no-print" aria-label="Rubriques des dépenses">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end className={({ isActive }) => (isActive ? 'on' : undefined)}>{t.label}</NavLink>
      ))}
    </nav>
  );
}
