import { Injectable, NgZone, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { ToastService } from './toast.service';

/** Sans activité pendant ce délai, la session est fermée. */
export const DELAI_INACTIVITE_MS = 30 * 60 * 1000;
/** Avertissement affiché avant la déconnexion. */
const PREAVIS_MS = 60 * 1000;
export const CLE_DERNIERE_ACTIVITE = 'yombaledu.derniere_activite';
const CLE = CLE_DERNIERE_ACTIVITE;
const EVENEMENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'];

/**
 * Déconnecte après 30 minutes sans activité.
 *
 * Un poste de secrétariat ou de caisse reste souvent ouvert et sans
 * surveillance : la session ne doit pas rester utilisable indéfiniment. Une
 * minute avant, une fenêtre propose de rester connecté.
 *
 * La dernière activité est gardée dans le navigateur, partagée par tous les
 * onglets (travailler dans l'un garde l'autre ouvert) et relue au retour :
 * un ordinateur rouvert le lendemain ne retrouve pas la session ouverte.
 */
@Injectable({ providedIn: 'root' })
export class InactiviteService {
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  private zone = inject(NgZone);

  /** Secondes avant la déconnexion, pendant le préavis ; `null` sinon. */
  readonly avertissement = signal<number | null>(null);

  private derniereEcriture = 0;
  private demarre = false;

  demarrer(): void {
    if (this.demarre) return;
    this.demarre = true;
    // Hors de la zone Angular : un mouvement de souris ne doit pas relancer
    // la détection de changements de toute l'application.
    this.zone.runOutsideAngular(() => {
      for (const evenement of EVENEMENTS) {
        window.addEventListener(evenement, () => this.activite(), { passive: true });
      }
      setInterval(() => this.verifier(), 1000);
    });
    this.verifier();
  }

  /** « Rester connecté » dans la fenêtre de préavis. */
  resterConnecte(): void {
    this.noter(true);
    this.avertissement.set(null);
  }

  private activite(): void {
    // Pendant le préavis, seul le bouton prolonge : sinon un simple
    // mouvement fermerait la fenêtre sans que la personne l'ait lue.
    if (this.avertissement() !== null) return;
    this.noter(false);
  }

  private noter(force: boolean): void {
    const maintenant = Date.now();
    if (!force && maintenant - this.derniereEcriture < 5000) return;
    this.derniereEcriture = maintenant;
    try {
      localStorage.setItem(CLE, String(maintenant));
    } catch {
      // Stockage refusé : la session ne suit que cet onglet.
    }
  }

  private derniere(): number {
    try {
      const valeur = Number(localStorage.getItem(CLE));
      return valeur > 0 ? valeur : this.derniereEcriture;
    } catch {
      return this.derniereEcriture;
    }
  }

  private verifier(): void {
    if (!this.auth.isAuthenticated) {
      if (this.avertissement() !== null) this.zone.run(() => this.avertissement.set(null));
      return;
    }
    if (!this.derniere()) this.noter(true);
    const reste = DELAI_INACTIVITE_MS - (Date.now() - this.derniere());
    if (reste <= 0) {
      this.zone.run(() => {
        this.avertissement.set(null);
        this.auth.logout();
        this.toast.info('Session fermée',
          'Vous avez été déconnecté après 30 minutes sans activité. Reconnectez-vous pour continuer.');
      });
      try { localStorage.removeItem(CLE); } catch { /* rien à faire */ }
      return;
    }
    const secondes = reste <= PREAVIS_MS ? Math.ceil(reste / 1000) : null;
    if (secondes !== this.avertissement()) this.zone.run(() => this.avertissement.set(secondes));
  }
}
