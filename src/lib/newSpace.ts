// Première ouverture d'une entreprise tout juste créée : l'écran « Votre espace est prêt » s'affiche une fois.
export const NEW_SPACE_KEY = 'yoonfleet-espace-cree';

export function markNewSpace() {
  try {
    sessionStorage.setItem(NEW_SPACE_KEY, '1');
  } catch {
    /* navigation privée */
  }
}

export function hasNewSpace(): boolean {
  try {
    return sessionStorage.getItem(NEW_SPACE_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearNewSpace() {
  try {
    sessionStorage.removeItem(NEW_SPACE_KEY);
  } catch {
    /* navigation privée */
  }
}
