/**
 * Outils pour les pièces jointes (justificatifs d'absence, de dépense).
 */

/** Au-delà, une photo est réduite avant l'envoi. */
const SEUIL_REDUCTION = 900 * 1024;
const COTE_MAX = 1800;

/**
 * Réduit une photo prise au téléphone (souvent 3 à 6 Mo) en JPEG d'environ
 * 300 Ko à 1 Mo, encore lisible pour un certificat médical.
 *
 * Sans cela l'envoi échouait : le serveur web refuse par défaut les corps de
 * plus de 1 Mo, et l'API ceux de plus de 5 Mo. Un PDF, une petite image ou
 * un format que le navigateur ne sait pas décoder (HEIC hors Safari) est
 * rendu tel quel : le serveur dira s'il l'accepte.
 */
export async function reduireImage(fichier: File): Promise<File> {
  if (!fichier.type.startsWith('image/') || fichier.size <= SEUIL_REDUCTION) return fichier;
  try {
    const image = await createImageBitmap(fichier);
    const echelle = Math.min(1, COTE_MAX / Math.max(image.width, image.height));
    const largeur = Math.round(image.width * echelle);
    const hauteur = Math.round(image.height * echelle);
    const canvas = document.createElement('canvas');
    canvas.width = largeur;
    canvas.height = hauteur;
    const contexte = canvas.getContext('2d');
    if (!contexte) return fichier;
    contexte.drawImage(image, 0, 0, largeur, hauteur);
    image.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.82));
    if (!blob || blob.size >= fichier.size) return fichier;
    const nom = fichier.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nom, { type: 'image/jpeg' });
  } catch {
    return fichier;
  }
}

/**
 * Ouvre un fichier téléchargé par l'API dans un nouvel onglet.
 *
 * L'onglet est ouvert *avant* la requête, pendant le clic : ouvert après,
 * dans la réponse, il était pris pour une fenêtre surgissante et bloqué —
 * la pièce « ne s'affichait pas ». S'il est bloqué malgré tout, le fichier
 * est téléchargé.
 */
export function ouvrirDansUnOnglet(): (blob: Blob | null, nom?: string) => void {
  const onglet = window.open('', '_blank');
  if (onglet) onglet.document.title = 'Ouverture…';
  return (blob, nom = 'piece-jointe') => {
    if (!blob) {
      onglet?.close();
      return;
    }
    const url = URL.createObjectURL(blob);
    if (onglet && !onglet.closed) {
      onglet.location.href = url;
    } else {
      const lien = document.createElement('a');
      lien.href = url;
      lien.download = nom;
      lien.click();
    }
    // Révoqué plus tard : trop tôt, l'onglet n'a pas fini de la lire.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
}

/** Message lisible pour un envoi refusé, y compris par le serveur web (413). */
export function messageRefusFichier(e: any): string {
  if (e?.status === 413) return 'fichier trop lourd pour le serveur (5 Mo au plus).';
  if (e?.status === 0) return 'connexion interrompue pendant l’envoi, réessayez.';
  const corps = e?.error;
  return corps?.fichier?.[0] ?? corps?.fichier ?? corps?.detail ?? 'réessayez avec un autre fichier.';
}
