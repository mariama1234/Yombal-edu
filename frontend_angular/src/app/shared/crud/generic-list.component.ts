import { Component, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { GenericCrudService } from './generic-crud.service';
import { ENTITY_CONFIGS } from './entity-configs';
import { EntityConfig, EtapeSuivante, FieldConfig, FiltreConfig, LienLigne, RowAction } from './crud-config.model';
import { CreerAccesComponent } from '../acces/creer-acces.component';
import { PaginationComponent } from '../pagination/pagination.component';
import { ConfirmerSuppressionComponent } from './confirmer-suppression.component';
import { AnneeScolaireService } from '../../core/services/annee-scolaire.service';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { Module } from '../../core/models/models';
import { MODULE_DE_L_ENTITE } from '../../core/guards/acces.guard';
import { dateDuJour } from '../dates';
import { ouvrirDansUnOnglet } from '../fichiers';

@Component({
  selector: 'app-generic-list',
  standalone: true,
  imports: [CommonModule, RouterLink, CreerAccesComponent, PaginationComponent, ConfirmerSuppressionComponent],
  templateUrl: './generic-list.component.html',
})
export class GenericListComponent implements OnInit {
  config!: EntityConfig;
  items = signal<any[]>([]);
  loading = signal(true);
  total = signal(0);
  /** Page affichée ; l'API renvoie `taillePage` lignes à la fois. */
  page = signal(1);
  readonly taillePage = 20;
  erreur = signal<string | null>(null);

  /** Fiche dont on est en train de créer le compte de connexion. */
  accesPour = signal<any | null>(null);

  /** Libellé du dernier élément envoyé à la corbeille, pour offrir de le récupérer. */
  dernierSupprime = signal<string | null>(null);

  /** Enregistrement qui vient d'être fait depuis le formulaire : on propose la suite. */
  enregistre = signal<{ libelle: string | null; creation: boolean } | null>(null);

  /** Valeur choisie dans chaque liste déroulante, par paramètre d'URL. */
  valeursFiltres = signal<Record<string, string>>({});
  optionsFiltres = signal<Record<string, any[]>>({});

  /** Sélecteur de période (`selecteurPeriode`) : la vue et sa date de référence. */
  vue = signal<'annuelle' | 'mensuelle' | 'hebdomadaire'>('annuelle');
  datePeriode = signal(dateDuJour());

  /** Vrai le temps d'enregistrer un nouvel ordre, ou de préparer un téléchargement. */
  occupe = signal(false);
  private http = inject(HttpClient);

  annees = inject(AnneeScolaireService);
  private toast = inject(ToastService);
  private auth = inject(AuthService);

  /**
   * Ajout, modification, suppression et actions de ligne : seulement si
   * l'entité n'est pas en consultation seule *et* que le profil peut écrire
   * dans son module. Un comptable voit les classes, il ne les modifie pas.
   */
  modifiable(): boolean {
    if (!this.config || this.config.lectureSeule) return false;
    return this.auth.peutEcrire(MODULE_DE_L_ENTITE[this.config.key]);
  }

  constructor(private route: ActivatedRoute, private router: Router, private crud: GenericCrudService<any>) {
    // Changer d'année dans le bandeau haut recharge la liste courante, sans
    // que l'utilisateur ait à revenir dessus.
    effect(() => {
      this.annees.idAnnee();
      if (!this.config?.filtreParAnnee) return;
      // Un filtre qui suit l'année (les classes) perd son choix : la classe
      // retenue n'existe pas dans l'autre année.
      untracked(() => {
        if ((this.config.filtres ?? []).some((f) => this.filtreSuitLAnnee(f))) {
          this.valeursFiltres.update((v) => {
            const reste = { ...v };
            for (const f of this.config.filtres ?? []) if (this.filtreSuitLAnnee(f)) delete reste[f.param];
            return reste;
          });
          this.chargerFiltres();
        }
      });
      this.page.set(1);
      this.charger();
    });
  }

  ngOnInit(): void {
    this.route.data.subscribe((data) => {
      this.config = ENTITY_CONFIGS[data['entityKey']];
      this.valeursFiltres.set({});
      // Changement d'écran : les lignes de l'écran précédent n'ont pas les
      // mêmes colonnes, elles ne doivent pas rester affichées.
      this.items.set([]);
      this.page.set(1);
      this.dernierSupprime.set(null);
      // Transmis par le formulaire à la navigation ; effacé aussitôt lu, sans
      // quoi un rafraîchissement de la page ferait réapparaître le bandeau.
      const etat = history.state?.enregistre ?? null;
      this.enregistre.set(etat);
      if (etat) history.replaceState({ ...history.state, enregistre: null }, '');
      this.chargerFiltres();
      this.charger();
    });
  }

  /** Vrai quand la liste affichée est restreinte à une année archivée. */
  surUneArchive(): boolean {
    return !!this.config?.filtreParAnnee && this.annees.consulteUneArchive();
  }

  libelleAnnee(): string {
    return this.annees.anneeCourante()?.libelle ?? '';
  }

  charger(): void {
    this.loading.set(true);
    const params: Record<string, string> = {};
    const id = this.annees.idAnnee();
    if (this.config.filtreParAnnee && id !== null) {
      params['id_annee_scolaire'] = String(id);
    }
    // Hors suivi : l'effet de l'année ne doit pas se relancer à chaque filtre,
    // `filtrer()` recharge déjà.
    for (const [param, valeur] of Object.entries(untracked(() => this.valeursFiltres()))) {
      if (valeur) params[param] = valeur;
    }
    Object.assign(params, untracked(() => this.parametresPeriode()));
    // Une liste qu'on réordonne doit être entière : déplacer une ligne parmi
    // les vingt premières en laisserait d'autres à un rang inchangé.
    if (this.config.reordonnable) {
      params['page_size'] = '200';
    } else {
      params['page'] = String(untracked(() => this.page()));
      params['page_size'] = String(this.taillePage);
    }
    // Filtre obligatoire dont les options ne sont pas encore là : on attend
    // plutôt que d'afficher toute la liste d'un coup. Sans aucune option (pas
    // de niveau créé), la liste s'affiche entière.
    const options = untracked(() => this.optionsFiltres());
    if ((this.config.filtres ?? []).some(
      (f) => f.obligatoire && !params[f.param] && options[f.param] === undefined)) {
      return;
    }
    this.crud.list(this.config.endpoint, params).subscribe({
      next: (res) => {
        // La dernière ligne d'une page vient d'être supprimée : on recule
        // d'une page plutôt que d'afficher un tableau vide.
        if (!res.results.length && res.count > 0 && untracked(() => this.page()) > 1) {
          this.page.update((p) => p - 1);
          this.charger();
          return;
        }
        this.items.set(res.results);
        this.total.set(res.count);
        this.loading.set(false);
      },
      error: (e) => {
        // Page qui n'existe plus (filtre changé entre-temps) : retour à la première.
        if (e?.status === 404 && untracked(() => this.page()) > 1) {
          this.page.set(1);
          this.charger();
          return;
        }
        this.loading.set(false);
      },
    });
  }

  allerPage(page: number): void {
    this.page.set(page);
    this.charger();
  }

  /** Le filtre propose les lignes d'une liste qui suit l'année (les classes). */
  private filtreSuitLAnnee(filtre: FiltreConfig): boolean {
    return !!filtre.optionsEndpoint && !!ENTITY_CONFIGS[filtre.optionsEndpoint]?.filtreParAnnee;
  }

  private chargerFiltres(): void {
    this.optionsFiltres.set({});
    for (const filtre of this.config.filtres ?? []) {
      if (filtre.options || !filtre.optionsEndpoint) {
        this.optionsFiltres.update((o) => ({
          ...o, [filtre.param]: (filtre.options ?? []).map((x) => ({ id: x.value, libelle: x.label })),
        }));
        continue;
      }
      // Une liste déroulante doit tout proposer, pas la première page. Les
      // classes proposées sont celles de l'année du bandeau.
      const params: Record<string, string> = { page_size: '200' };
      const id = this.annees.idAnnee();
      if (this.filtreSuitLAnnee(filtre) && id !== null) params['id_annee_scolaire'] = String(id);
      this.crud.list(filtre.optionsEndpoint, params).subscribe({
        next: (res) => {
          const options = res.results ?? [];
          this.optionsFiltres.update((o) => ({ ...o, [filtre.param]: options }));
          if (filtre.obligatoire && options.length && !this.valeursFiltres()[filtre.param]) {
            this.valeursFiltres.update((v) => ({ ...v, [filtre.param]: String(options[0].id) }));
          }
          if (filtre.obligatoire) { this.page.set(1); this.charger(); }
        },
        error: () => {
          this.optionsFiltres.update((o) => ({ ...o, [filtre.param]: [] }));
          if (filtre.obligatoire) this.charger();
        },
      });
    }
  }

  libelleOption(filtre: FiltreConfig, option: any): string {
    if (filtre.options) return option.libelle;
    return option[filtre.optionsLabelKey || 'nom'] ?? `#${option.id}`;
  }

  // ---- Sélecteur de période -----------------------------------------------

  private parametresPeriode(): Record<string, string> {
    if (!this.config?.selecteurPeriode || this.vue() === 'annuelle') return {};
    return { vue: this.vue(), date: this.datePeriode() || dateDuJour() };
  }

  choisirVue(vue: string): void {
    this.vue.set(vue as 'annuelle' | 'mensuelle' | 'hebdomadaire');
    this.page.set(1);
    this.charger();
  }

  choisirDate(date: string): void {
    this.datePeriode.set(date);
    if (this.vue() !== 'annuelle') { this.page.set(1); this.charger(); }
  }

  /** Recule ou avance d'un mois ou d'une semaine, selon la vue. */
  decaler(sens: 1 | -1): void {
    const [a, m, j] = (this.datePeriode() || dateDuJour()).split('-').map(Number);
    const d = this.vue() === 'mensuelle' ? new Date(a, m - 1 + sens, 1) : new Date(a, m - 1, j + 7 * sens);
    const deux = (n: number) => String(n).padStart(2, '0');
    this.choisirDate(`${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`);
  }

  // ---- Ordre d'affichage ---------------------------------------------------

  /**
   * Monte ou descend une ligne d'un cran, puis enregistre l'ordre de la liste
   * affichée. L'écran bouge tout de suite ; un refus du serveur le remet
   * comme il était.
   */
  /** Vrai si la ligne peut monter (-1) ou descendre (1) d'un cran. */
  peutDeplacer(index: number, sens: 1 | -1): boolean {
    const lignes = this.items();
    const cible = index + sens;
    if (cible < 0 || cible >= lignes.length) return false;
    const groupe = this.config.groupeOrdre;
    return !groupe || (lignes[index][groupe] ?? null) === (lignes[cible][groupe] ?? null);
  }

  deplacer(index: number, sens: 1 | -1): void {
    const lignes = [...this.items()];
    const cible = index + sens;
    if (!this.peutDeplacer(index, sens) || this.occupe()) return;
    const avant = this.items();
    [lignes[index], lignes[cible]] = [lignes[cible], lignes[index]];
    this.items.set(lignes);
    this.occupe.set(true);
    this.http.post(`${environment.apiUrl}/${this.config.endpoint}/reordonner/`,
                   { ids: lignes.map((l) => l.id) }).subscribe({
      next: () => this.occupe.set(false),
      error: (e) => {
        this.items.set(avant);
        this.occupe.set(false);
        this.erreur.set(e?.error?.ids ?? e?.error?.detail ?? 'Le nouvel ordre n’a pas pu être enregistré.');
      },
    });
  }

  // ---- Pièce jointe -----------------------------------------------------------

  /** Le champ « fichier » de l'écran (justificatif d'absence, de dépense), s'il y en a un. */
  champFichier(): FieldConfig | undefined {
    return this.config?.fields.find((f) => f.type === 'fichier' && !!f.fichier);
  }

  aUnePiece(item: any): boolean {
    const champ = this.champFichier();
    return !!champ?.fichier && !!item[champ.fichier.presente];
  }

  /** Ouvre la pièce depuis la liste, sans passer par le formulaire. */
  voirPiece(item: any): void {
    const champ = this.champFichier();
    if (!champ?.fichier) return;
    const afficher = ouvrirDansUnOnglet();
    this.crud.lireFichier(this.config.endpoint, item.id, champ.fichier.chemin).subscribe({
      next: (blob) => afficher(blob),
      error: () => {
        afficher(null);
        this.erreur.set('La pièce jointe est introuvable sur le serveur : joignez-la de nouveau depuis « Modifier ».');
      },
    });
  }

  // ---- Téléchargement --------------------------------------------------------

  telecharger(): void {
    const telechargement = this.config.telechargement;
    if (!telechargement || this.occupe()) return;
    const params: Record<string, string> = {};
    const id = this.annees.idAnnee();
    if (this.config.filtreParAnnee && id !== null) params['id_annee_scolaire'] = String(id);
    for (const [param, valeur] of Object.entries(this.valeursFiltres())) if (valeur) params[param] = valeur;
    Object.assign(params, this.parametresPeriode());
    this.occupe.set(true);
    this.http.get(`${environment.apiUrl}/${this.config.endpoint}/${telechargement.chemin}/`, {
      params, responseType: 'blob', observe: 'response',
    }).subscribe({
      next: (reponse) => {
        const nom = /filename="?([^"]+)"?/.exec(reponse.headers.get('Content-Disposition') ?? '');
        const url = URL.createObjectURL(reponse.body!);
        const lien = document.createElement('a');
        lien.href = url;
        lien.download = nom ? nom[1] : 'document.pdf';
        lien.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.occupe.set(false);
      },
      error: () => {
        this.erreur.set('Le document n’a pas pu être préparé.');
        this.occupe.set(false);
      },
    });
  }

  filtrer(param: string, valeur: string): void {
    this.valeursFiltres.update((v) => ({ ...v, [param]: valeur }));
    // Un filtre change le nombre de pages : rester en page 4 afficherait vide.
    this.page.set(1);
    this.charger();
  }

  filtreActif(): boolean {
    return Object.values(this.valeursFiltres()).some((v) => !!v);
  }

  /** Ligne dont on confirme la suppression (fenêtre avec ses dépendances). */
  aSupprimer = signal<any | null>(null);
  suppressionEnCours = signal(false);

  libelleLigne(item: any): string {
    const colonne = this.config.columns[0]?.key;
    return String(item.nom_complet ?? item.libelle ?? (colonne && item[colonne]) ?? `#${item.id}`);
  }

  /** Ouvre la fenêtre qui liste ce que la suppression emporterait. */
  demanderSuppression(item: any): void {
    this.erreur.set(null);
    this.aSupprimer.set(item);
  }

  supprimer(item: any): void {
    this.suppressionEnCours.set(true);
    this.erreur.set(null);
    this.dernierSupprime.set(null);
    this.enregistre.set(null);
    this.crud.remove(this.config.endpoint, item.id).subscribe({
      next: () => {
        const colonne = this.config.columns[0]?.key;
        this.dernierSupprime.set(colonne ? this.libelleLigne(item) : `#${item.id}`);
        this.aSupprimer.set(null);
        this.suppressionEnCours.set(false);
        this.toast.succes('Placé dans la corbeille',
                          `« ${this.dernierSupprime()} » reste récupérable depuis la corbeille.`);
        // Une année supprimée ne doit plus être proposée dans le bandeau haut.
        if (this.config.endpoint === 'annees-scolaires') this.annees.recharger();
        this.charger();
      },
      error: (e) => {
        this.aSupprimer.set(null);
        this.suppressionEnCours.set(false);
        this.erreur.set(e?.error?.detail ?? 'La suppression a échoué.');
      },
    });
  }

  /**
   * Créer le compte de connexion d'une fiche : réservé à la direction, et
   * seulement tant que la fiche n'en a pas.
   */
  peutCreerUnAcces(item: any): boolean {
    return !!this.config?.acces && this.auth.peutEcrire('comptes') && !item.a_un_acces;
  }

  libelleAcces(item: any): string {
    const cle = this.config?.acces?.libelle ?? 'nom_complet';
    const nom = item[cle] ?? `${item.prenom ?? ''} ${item.nom ?? ''}`.trim();
    return nom || `#${item.id}`;
  }

  accesCree(): void {
    this.accesPour.set(null);
    this.charger();
  }

  /** Paramètres d'URL d'un raccourci de ligne, ex: `{ classe: 12 }`. */
  parametresLien(lien: LienLigne, item: any): Record<string, unknown> {
    return { [lien.parametre]: item[lien.champ ?? 'id'] };
  }

  ouvrirNouveau(): void {
    this.router.navigate([this.router.url, 'nouveau']);
  }

  actionVisible(action: RowAction, item: any): boolean {
    if (!action.visibleSi) return true;
    return item[action.visibleSi.champ] === action.visibleSi.valeur;
  }

  lancerAction(action: RowAction, item: any): void {
    if (action.confirmation && !confirm(action.confirmation)) return;
    this.erreur.set(null);
    this.crud.action(this.config.endpoint, item.id, action.chemin).subscribe({
      next: (reponse: any) => {
        // Une action qui s'explique (« paramètres envoyés à … ») le dit.
        if (reponse?.detail) this.toast.succes(action.label, reponse.detail);
        this.charger();
      },
      error: (e) => this.erreur.set(e?.error?.detail ?? "L'action a échoué."),
    });
  }

  /**
   * Les étapes suivantes ouvertes au profil : une suite vers un écran qu'il
   * ne peut pas ouvrir ne lui est pas proposée.
   */
  etapesVisibles(): EtapeSuivante[] {
    return (this.config?.suite ?? []).filter((e) => this.accesOuvert(e.module));
  }

  accesOuvert(regle?: string): boolean {
    if (!regle) return true;
    const [module, niveau] = regle.split(':');
    return niveau === 'ecriture'
      ? this.auth.peutEcrire(module as Module)
      : this.auth.peutLire(module as Module);
  }

}
