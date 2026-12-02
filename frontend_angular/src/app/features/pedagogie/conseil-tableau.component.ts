import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { PedagogieService } from './pedagogie.service';

interface LigneConseil {
  id_eleve: number;
  matricule: string;
  nom: string;
  prenom: string;
  moyenne: string | null;
  rang: number | null;
  appreciation: string | null;
  decision: string | null;
}

interface TableauConseil {
  conseil: { id: number; classe: string; periode: string; date: string };
  decisions: { valeur: string; libelle: string }[];
  lignes: LigneConseil[];
}

/**
 * Tableau d'un conseil de classe : pour chaque élève, sa moyenne et son rang
 * (du bulletin de la période), l'appréciation et la décision du conseil.
 *
 * Tout se saisit dans le tableau et s'enregistre d'un envoi. La décision et
 * l'appréciation sont reprises en bas du bulletin de l'élève ; la liste des
 * élèves qui passent en classe supérieure s'exporte en Excel.
 */
@Component({
  selector: 'app-conseil-tableau',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <p class="module-eyebrow">Pédagogie</p>
    <div class="page-head">
      <div>
        <h1>Conseil de classe</h1>
        @if (tableau(); as t) {
          <p>{{ t.conseil.classe }} — {{ t.conseil.periode }} · conseil du {{ t.conseil.date | date:'dd/MM/yyyy' }}</p>
        }
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <a class="btn-ghost" routerLink="/conseils-classe">← Conseils de classe</a>
        <button type="button" class="btn-ghost" [disabled]="!nbAdmis() || occupe()" (click)="exporterAdmis()">
          Exporter les admis (Excel)
        </button>
      </div>
    </div>

    @if (erreur()) { <div class="form-error">{{ erreur() }}</div> }

    @if (chargement()) {
      <div class="panel"><p class="hint">Chargement…</p></div>
    } @else {
      @if (tableau(); as t) {
      <div class="panel">
        @if (!t.lignes.length) {
          <p class="hint">Aucun élève inscrit dans cette classe.</p>
        } @else {
          @if (sansBulletin()) {
            <p class="hint" style="margin-top:0;">
              {{ sansBulletin() }} élève(s) sans bulletin pour cette période : générez les bulletins
              (Pédagogie › Bulletins) pour voir leur moyenne et leur rang.
            </p>
          }
          @if (modifiable()) {
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-bottom:12px;">
              <span class="hint">Pour toute la classe :</span>
              <select class="input" style="width:auto;" #pourTous aria-label="Décision pour toute la classe">
                @for (d of t.decisions; track d.valeur) { <option [value]="d.valeur">{{ d.libelle }}</option> }
              </select>
              <button type="button" class="btn-ghost" style="padding:6px 12px; font-size:12.5px;"
                      (click)="appliquerATous(pourTous.value)">Appliquer aux élèves sans décision</button>
            </div>
          }
          <div style="overflow-x:auto;">
            <table class="simple">
              <thead>
                <tr><th>Rang</th><th>Élève</th><th>Moyenne /20</th><th>Appréciation</th><th>Décision</th></tr>
              </thead>
              <tbody>
                @for (l of lignes(); track l.id_eleve) {
                  <tr>
                    <td class="mono">{{ l.rang ?? '—' }}</td>
                    <td><strong>{{ l.nom }} {{ l.prenom }}</strong><br><span class="mono hint">{{ l.matricule }}</span></td>
                    <td class="mono">{{ l.moyenne !== null ? (+l.moyenne | number:'1.2-2') : '—' }}</td>
                    <td style="min-width:220px;">
                      @if (modifiable()) {
                        <input class="input" maxlength="255" [attr.aria-label]="'Appréciation de ' + l.prenom + ' ' + l.nom"
                               [ngModel]="l.appreciation ?? ''" (ngModelChange)="modifier(l, 'appreciation', $event)">
                      } @else { {{ l.appreciation || '—' }} }
                    </td>
                    <td style="min-width:200px;">
                      @if (modifiable()) {
                        <select class="input" [attr.aria-label]="'Décision pour ' + l.prenom + ' ' + l.nom"
                                [ngModel]="l.decision ?? ''" (ngModelChange)="modifier(l, 'decision', $event)">
                          <option value="">— à décider —</option>
                          @for (d of t.decisions; track d.valeur) { <option [value]="d.valeur">{{ d.libelle }}</option> }
                        </select>
                      } @else { {{ libelleDecision(l.decision) }} }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="form-actions" style="justify-content:space-between; align-items:center;">
            <span class="hint">{{ nbAdmis() }} élève(s) passent en classe supérieure.</span>
            @if (modifiable()) {
              <button type="button" class="btn-primary" [disabled]="occupe() || !modifie()" (click)="enregistrer()">
                {{ occupe() ? 'Enregistrement…' : 'Enregistrer les décisions' }}
              </button>
            }
          </div>
        }
      </div>
      }
    }
  `,
})
export class ConseilTableauComponent implements OnInit {
  private http = inject(HttpClient);
  private route = inject(ActivatedRoute);
  private toast = inject(ToastService);
  private auth = inject(AuthService);
  private pedagogie = inject(PedagogieService);

  idConseil = 0;
  tableau = signal<TableauConseil | null>(null);
  lignes = signal<LigneConseil[]>([]);
  chargement = signal(true);
  occupe = signal(false);
  modifie = signal(false);
  erreur = signal<string | null>(null);

  modifiable = computed(() => this.auth.peutEcrire('bulletins'));
  sansBulletin = computed(() => this.lignes().filter((l) => l.moyenne === null).length);
  nbAdmis = computed(() =>
    this.lignes().filter((l) => l.decision === 'passe' || l.decision === 'passe_sous_reserve').length);

  ngOnInit(): void {
    this.idConseil = Number(this.route.snapshot.queryParamMap.get('conseil'));
    if (!this.idConseil) {
      this.erreur.set('Choisissez un conseil dans la liste des conseils de classe.');
      this.chargement.set(false);
      return;
    }
    this.charger();
  }

  private charger(): void {
    this.http.get<TableauConseil>(`${environment.apiUrl}/conseils-classe/${this.idConseil}/tableau/`).subscribe({
      next: (t) => this.afficher(t),
      error: (e) => {
        this.erreur.set(e?.error?.detail ?? 'Ce conseil n’a pas pu être chargé.');
        this.chargement.set(false);
      },
    });
  }

  private afficher(t: TableauConseil): void {
    this.tableau.set(t);
    this.lignes.set(t.lignes.map((l) => ({ ...l })));
    this.modifie.set(false);
    this.chargement.set(false);
  }

  libelleDecision(valeur: string | null): string {
    return this.tableau()?.decisions.find((d) => d.valeur === valeur)?.libelle ?? '—';
  }

  modifier(ligne: LigneConseil, champ: 'appreciation' | 'decision', valeur: string): void {
    ligne[champ] = valeur || null;
    this.lignes.update((l) => [...l]);
    this.modifie.set(true);
  }

  appliquerATous(decision: string): void {
    for (const l of this.lignes()) if (!l.decision) l.decision = decision;
    this.lignes.update((l) => [...l]);
    this.modifie.set(true);
  }

  enregistrer(): void {
    this.occupe.set(true);
    this.erreur.set(null);
    const lignes = this.lignes().map((l) => ({
      id_eleve: l.id_eleve, appreciation: l.appreciation, decision: l.decision,
    }));
    this.http.post<TableauConseil>(`${environment.apiUrl}/conseils-classe/${this.idConseil}/tableau/`, { lignes })
      .subscribe({
        next: (t) => {
          this.occupe.set(false);
          this.afficher(t);
          this.toast.succes('Décisions enregistrées', 'Elles figurent désormais sur les bulletins de la période.');
        },
        error: (e) => {
          this.occupe.set(false);
          const corps = e?.error;
          this.erreur.set((Array.isArray(corps?.lignes) ? corps.lignes[0] : corps?.lignes)
                          ?? corps?.detail ?? 'L’enregistrement a échoué.');
        },
      });
  }

  exporterAdmis(): void {
    if (this.modifie()) {
      this.erreur.set('Enregistrez d’abord les décisions : l’export reprend ce qui est enregistré.');
      return;
    }
    this.occupe.set(true);
    this.pedagogie.telecharger(`/conseils-classe/${this.idConseil}/admis-export/`).subscribe({
      next: () => this.occupe.set(false),
      error: () => {
        this.occupe.set(false);
        this.erreur.set('L’export a échoué.');
      },
    });
  }
}
