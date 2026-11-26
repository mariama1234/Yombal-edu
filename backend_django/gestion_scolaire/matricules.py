"""
Matricule des élèves : `CODE-AAAA-NNNN`, par exemple `MIC-2026-0003`.

* `CODE` : le code de l'école (`Ecole.code_ecole`) ;
* `AAAA` : l'année de début de l'année scolaire d'inscription (2026 pour
  2026-2027) ;
* `NNNN` : l'ordre d'arrivée dans l'école cette année-là, sur quatre
  chiffres, qui repart à 0001 chaque année.

C'est le format d'origine de l'application, rétabli à la demande de l'école
après un passage par `CODE-NNNNN-G-AA` (genre et année de naissance). Les
élèves qui ont reçu un matricule dans ce format intermédiaire le gardent : il
est imprimé sur leurs factures et leurs reçus. Il n'entre pas dans le décompte.

Un matricule ne change jamais : ni à la réinscription, ni quand on complète
la fiche de l'élève.
"""
import re
import unicodedata

# L'année et le numéro, quel que soit le code : un code d'école modifié après
# coup ne doit pas faire repartir la numérotation de l'année à 1.
_FORMAT = re.compile(r"^.+-(?P<annee>\d{4})-(?P<numero>\d{4,})$")

CODE_LONGUEUR_MAX = 10
_CODE_VALIDE = re.compile(rf"^[A-Z0-9]{{2,{CODE_LONGUEUR_MAX}}}$")


def annee_du_matricule(annee_scolaire):
    """« 2026-2027 » → 2026 ; à défaut d'un libellé chiffré, l'année de début."""
    chiffres = re.sub(r"\D", "", annee_scolaire.libelle or "")[:4]
    return int(chiffres) if len(chiffres) == 4 else annee_scolaire.date_debut.year


def composer(code, annee, numero):
    return f"{code}-{annee}-{numero:04d}"


def dernier_numero(matricules, annee):
    """Le plus grand numéro de l'année parmi ces matricules (0 s'il n'y en a pas)."""
    numeros = (_FORMAT.match(m or "") for m in matricules)
    return max((int(t["numero"]) for t in numeros if t and int(t["annee"]) == annee), default=0)


def normaliser_code(valeur):
    """Majuscules, sans accent ni séparateur : « Mic-Cité » donne « MICCITE »."""
    sans_accent = unicodedata.normalize("NFKD", valeur or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Z0-9]", "", sans_accent.upper())


def code_valide(code):
    return bool(_CODE_VALIDE.match(code or ""))


def code_depuis_nom(nom, pris):
    """
    Code proposé d'après le nom de l'école, absent de `pris`. Le mot « école »
    est retiré, sauf s'il ne reste presque rien (« École A » donne ECOLEA) :
    sinon toutes les écoles commenceraient par ECOLE.
    """
    mots = [m for m in re.split(r"\s+", nom or "") if normaliser_code(m) != "ECOLE"]
    base = normaliser_code("".join(mots))[:6]
    if len(base) < 3:
        base = normaliser_code(nom)[:6]
    if len(base) < 2:
        base = "ECOLE"
    candidat, rang = base, 1
    while candidat in pris:
        rang += 1
        suffixe = str(rang)
        candidat = base[:CODE_LONGUEUR_MAX - len(suffixe)] + suffixe
    return candidat


def prochain_numero(ecole, annee):
    """
    L'ordre d'arrivée suivant dans l'école, pour l'année `annee` (ex. 2026).

    Fondé sur le plus grand numéro déjà attribué et non sur un décompte : une
    suppression au milieu de la liste ne provoque pas de collision.

    À appeler dans une transaction : la ligne de l'école est verrouillée pour
    que deux inscriptions simultanées ne tirent pas le même numéro. Verrouiller
    les élèves ne suffisait pas : sans élève encore numéroté cette année, il
    n'y a rien à verrouiller.
    """
    from . import models

    type(ecole).objects.select_for_update().filter(pk=ecole.pk).first()
    return dernier_numero(models.Eleve.objects.filter(id_ecole=ecole, matricule__contains=f"-{annee}-")
                          .values_list("matricule", flat=True), annee) + 1
