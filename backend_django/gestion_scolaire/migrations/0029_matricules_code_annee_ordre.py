"""
Bascule les matricules `CODE-NNNNN-G-AA` (ex. MIC-00001-2-13) au format
`CODE-AAAA-NNNN` (ex. MIC-2026-0001), rétabli comme seul format de l'école.

Pour chaque élève concerné :

* `AAAA` : l'année de sa première inscription (2026 pour 2026-2027), à défaut
  l'année de sa date de première inscription ;
* `NNNN` : son ordre d'arrivée dans l'école cette année-là, tiré de l'ancien
  numéro chronologique (00001 arrivé avant 00002), à la suite des matricules
  de l'année déjà au bon format pour ne jamais en réattribuer un.

Le code de l'école en tête est conservé tel qu'il figure sur le matricule.
Les matricules d'un autre format ne sont pas touchés. Irréversible : l'ancien
matricule n'est pas conservé (l'école a choisi de tout basculer).
"""
import re
from collections import defaultdict

from django.db import migrations

INTERMEDIAIRE = re.compile(r"^(?P<code>.+)-(?P<numero>\d{5})-[012]-\d{2}$")
DEFINITIF = re.compile(r"^.+-(?P<annee>\d{4})-(?P<numero>\d{4,})$")


def _annee(annee_scolaire):
    chiffres = re.sub(r"\D", "", annee_scolaire.libelle or "")[:4]
    return int(chiffres) if len(chiffres) == 4 else annee_scolaire.date_debut.year


def basculer(apps, schema_editor):
    Eleve = apps.get_model("gestion_scolaire", "Eleve")
    Inscription = apps.get_model("gestion_scolaire", "Inscription")

    # (école, année) -> élèves à renuméroter, et plus grand numéro déjà pris.
    a_renumeroter = defaultdict(list)
    derniers = defaultdict(int)

    for eleve in Eleve.objects.all().only("pk", "id_ecole_id", "matricule", "date_premiere_inscription"):
        definitif = DEFINITIF.match(eleve.matricule or "")
        if definitif:
            cle = (eleve.id_ecole_id, int(definitif["annee"]))
            derniers[cle] = max(derniers[cle], int(definitif["numero"]))
            continue
        trouve = INTERMEDIAIRE.match(eleve.matricule or "")
        if not trouve:
            continue
        premiere = (Inscription.objects.filter(id_eleve_id=eleve.pk)
                    .select_related("id_annee_scolaire")
                    .order_by("id_annee_scolaire__date_debut", "date_inscription", "pk").first())
        if premiere is not None:
            annee = _annee(premiere.id_annee_scolaire)
        elif eleve.date_premiere_inscription:
            annee = eleve.date_premiere_inscription.year
        else:
            continue  # aucune année connue : le matricule reste tel quel
        a_renumeroter[(eleve.id_ecole_id, annee)].append(
            (int(trouve["numero"]), eleve.pk, trouve["code"]))

    for (ecole, annee), eleves in a_renumeroter.items():
        numero = derniers[(ecole, annee)]
        for _, pk, code in sorted(eleves):
            numero += 1
            Eleve.objects.filter(pk=pk).update(matricule=f"{code}-{annee}-{numero:04d}")


class Migration(migrations.Migration):

    dependencies = [
        ("gestion_scolaire", "0028_eleve_lieu_naissance"),
    ]

    operations = [
        migrations.RunPython(basculer, migrations.RunPython.noop),
    ]
