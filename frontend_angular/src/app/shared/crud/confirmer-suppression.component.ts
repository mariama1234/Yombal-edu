import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

interface Apercu {
  elements: { libelle: string; nombre: number }[];
  bloque: string | null;
}

/**
 * Fenêtre de confirmation d'une suppression.
 *
 * Avant de supprimer, elle montre ce qui partira avec l'élément : supprimer
 * un élève emporte ses notes, ses paiements, ses absences… Sans cette liste,
 * un clic suffisait à effacer une année de saisie sans le savoir. Tout reste
 * récupérable depuis la corbeille, et la fenêtre le dit.
 *
 * Elle ne supprime rien elle-même : elle émet `confirme`, l'écran supprime.
 */
@Component({
  selector: 'app-confirmer-suppression',
  standalone: true,
  template: `
    <div class="fenetre-voile" role="presentation" (click)="annule.emit()">
      <div class="fenetre" role="alertdialog" aria-modal="true" aria-labelledby="titre-suppression"
           (click)="$event.stopPropagation()">
        <div id="titre-suppression" class="fenetre-titre">Supprimer « {{ libelle() }} » ?</div>

        @if (chargement()) {
          <p class="hint">Recherche de ce qui en dépend…</p>
        } @else if (apercu()?.bloque) {
          <p style="color:var(--red);">{{ apercu()?.bloque }}</p>
        } @else if (apercu()?.elements?.length) {
          <p>Les éléments suivants en dépendent et <strong>seront supprimés avec lui</strong> :</p>
          <ul class="fenetre-liste">
            @for (e of apercu()!.elements; track e.libelle) {
              <li><span>{{ e.libelle }}</span><strong>{{ e.nombre }}</strong></li>
            }
          </ul>
          <p class="hint">Tout restera récupérable depuis la corbeille, en un seul geste.</p>
        } @else {
          <p>Aucun autre élément n'en dépend. Il restera récupérable depuis la corbeille.</p>
        }
        @if (erreur()) { <p style="color:var(--red);">{{ erreur() }}</p> }

        <div class="fenetre-actions">
          <button type="button" class="btn-ghost" (click)="annule.emit()">Annuler</button>
          <button type="button" class="btn-danger" [disabled]="chargement() || !!apercu()?.bloque || enCours()"
                  (click)="confirme.emit()">
            @if (apercu()?.elements?.length) { Tout supprimer } @else { Supprimer }
          </button>
        </div>
      </div>
    </div>
  `,
})
export class ConfirmerSuppressionComponent implements OnInit {
  private http = inject(HttpClient);

  /** Ex. `eleves`, `classes` : la liste de l'API. */
  endpoint = input.required<string>();
  id = input.required<number>();
  libelle = input.required<string>();
  /** Vrai pendant la suppression, côté écran : évite un double clic. */
  enCours = input(false);

  confirme = output<void>();
  annule = output<void>();

  apercu = signal<Apercu | null>(null);
  chargement = signal(true);
  erreur = signal<string | null>(null);

  ngOnInit(): void {
    this.http.get<Apercu>(`${environment.apiUrl}/${this.endpoint()}/${this.id()}/dependances/`).subscribe({
      next: (a) => {
        this.apercu.set(a);
        this.chargement.set(false);
      },
      // Sans aperçu (liste sans corbeille, réseau), on laisse confirmer quand
      // même, en le disant : le serveur refusera s'il y a un blocage.
      error: () => {
        this.erreur.set('Impossible de lister ce qui en dépend. La suppression reste récupérable depuis la corbeille.');
        this.chargement.set(false);
      },
    });
  }
}
