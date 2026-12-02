import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastsComponent } from './shared/toast/toasts.component';
import { InactiviteService } from './core/services/inactivite.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToastsComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss'
})
export class AppComponent {
  title = 'frontend_angular';
  /** Déconnexion après 30 minutes sans activité, avec une minute de préavis. */
  inactivite = inject(InactiviteService);

  constructor() {
    this.inactivite.demarrer();
  }
}
