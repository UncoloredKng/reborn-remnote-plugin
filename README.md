# Reborn — Mots du jour

*Plugin RemNote · RemNote plugin* — [Français](#français) · [English](#english)

---

## Français

### Ce que fait le plugin
Chaque jour, le plugin ajoute dans RemNote les nouveaux mots de coréen et la forme de grammaire du jour, à partir d'un fichier JSON dont vous choisissez l'adresse.

- **Mots** : une carte par mot, coréen ⇄ français (les deux sens). La phrase d'exemple est rangée sous la carte et n'est pas révisée.
- **Grammaire** : sous une rubrique « Grammaire », une carte règle (forme ⇄ sens), avec la règle en dessous (non révisée). S'y ajoute une carte à trou par phrase d'exemple.
- **Rangement** : tout va dans le document « Mots du jour », avec une rubrique par date. Ce document est créé dans le document parent réglé (Korean par défaut).
- **Rattrapage** : si RemNote n'a pas été ouvert pendant quelques jours, les jours manqués présents dans le fichier sont ajoutés à la prochaine ouverture, du plus ancien au plus récent. Un mot ou une forme déjà ajoutés ne sont jamais recréés.
- **Bilan** : la commande « Reborn : où en sont mes 50 cartes ? » affiche les cartes révisées aujourd'hui et hier, et les cartes dues (documents comptés et toute la base). Ce calcul n'est jamais lancé à l'ouverture.

### Commandes
- `Reborn : ajouter les mots du jour maintenant` : lit le fichier tout de suite et ajoute ce qui manque.
- `Reborn : où en sont mes 50 cartes ?` : affiche le bilan des révisions.

### Réglages
| Réglage | Par défaut | Rôle |
|---|---|---|
| Adresse des mots du jour (JSON) | `words/mots-du-jour.json` de ce dépôt (raw.githubusercontent.com), mis à jour chaque matin | Adresse du fichier lu |
| Document qui contient « Mots du jour » | `Korean` | Document parent du document « Mots du jour » |
| Documents comptés | `Korean` | Documents dont les cartes dues sont comptées dans le bilan (séparés par des virgules) |
| Heure de début de la journée de révision | `4` | Heure à laquelle la journée de révision change, comme dans RemNote |
| Adresse du rapport (POST, optionnel) | vide | Si elle est réglée, reçoit un résumé (voir plus bas) |

### Format du fichier
```json
{
  "days": [
    {
      "date": "2026-12-22",
      "words": [{ "ko": "날씨", "fr": "temps (météo)", "example": "오늘은 날씨가 맑다.", "level": 2 }],
      "grammar": {
        "form": "-는 데다가",
        "meaning": "en plus de…",
        "rule": "V/A-는 데다가 : ajoute une 2e info dans le même sens",
        "clozes": ["비가 오는 {{데다가}} 바람도 분다."]
      }
    }
  ]
}
```
- `days` contient de préférence les 7 derniers jours, ce qui permet le rattrapage.
- Le texte entre `{{ }}` devient le trou de la carte.
- L'ancien format `{ "date": ..., "words": [...] }` reste accepté.
- Les dates futures sont ignorées.
- Le fichier `public/mots-du-jour.exemple.json` donne un exemple complet sur deux jours.

### Données et vie privée
- Le plugin lit et crée des Rems dans votre base (portée : All, ReadCreateModify). Il ne modifie et ne supprime aucune carte existante. Sa seule exception : il déplace une fois le document « Mots du jour » dans le document parent réglé.
- **Il n'envoie rien par défaut.** Il fait seulement deux types d'appels réseau :
  1. Il lit (GET) le fichier de mots, à l'adresse réglée.
  2. Il envoie (POST) un rapport, **uniquement si vous réglez une adresse de rapport**. Après un ajout, ce rapport contient la date et les mots et formes ajoutés. En fin de session de révision (une fois par heure au plus), il contient le nombre de cartes révisées aujourd'hui et hier et le nombre de cartes dues. Il ne contient jamais le contenu de vos notes.
- Il stocke trois listes synchronisées dans le stockage du plugin : les dates traitées, les mots ajoutés et les formes ajoutées. Elles servent à éviter les doublons.

### Développement
```bash
npm install
npm run dev     # sert le plugin sur http://localhost:8080
```
Dans RemNote : Réglages → Plugins → Build → Develop from localhost → `http://localhost:8080`.

---

## English

### What the plugin does
Every day, the plugin adds the day's new Korean words and grammar pattern to RemNote, from a JSON file whose address you choose.

- **Words**: one flashcard per word, Korean ⇄ French (both directions). The example sentence is placed under the card and is not practiced.
- **Grammar**: under a "Grammaire" heading, one rule card (pattern ⇄ meaning), with the rule below it (not practiced). One cloze card is added per example sentence.
- **Organization**: everything goes into the "Mots du jour" document, with one heading per date. That document is created inside the configured parent document (Korean by default).
- **Catch-up**: if RemNote was not opened for a few days, the missed days present in the file are added at the next launch, oldest first. A word or pattern that was already added is never created again.
- **Review summary**: the command "Reborn : où en sont mes 50 cartes ?" shows the cards reviewed today and yesterday, and the cards due (in the counted documents and in the whole knowledge base). This computation never runs at startup.

### Commands
- `Reborn : ajouter les mots du jour maintenant`: reads the file right away and adds whatever is missing.
- `Reborn : où en sont mes 50 cartes ?`: shows the review summary.

### Settings
| Setting | Default | Purpose |
|---|---|---|
| Adresse des mots du jour (JSON) | `words/mots-du-jour.json` in this repo (raw.githubusercontent.com), updated every morning | Address of the file to read |
| Document qui contient « Mots du jour » | `Korean` | Parent document of the "Mots du jour" document |
| Documents comptés | `Korean` | Documents whose due cards are counted in the summary (comma-separated) |
| Heure de début de la journée de révision | `4` | Hour at which the review day changes, as in RemNote |
| Adresse du rapport (POST, optional) | empty | If set, receives a summary (see below) |

### File format
See the JSON example in the French section above.
- `days` should preferably hold the last 7 days, which enables catch-up.
- Text inside `{{ }}` becomes the cloze deletion.
- The legacy `{ "date": ..., "words": [...] }` format is still accepted.
- Future dates are ignored.
- `public/mots-du-jour.exemple.json` contains a complete two-day example.

### Data and privacy
- The plugin reads and creates Rems in your knowledge base (scope: All, ReadCreateModify). It never edits or deletes existing cards. Its only exception: it moves the "Mots du jour" document into the configured parent document, once.
- **It sends nothing by default.** It makes only two kinds of network calls:
  1. It fetches (GET) the word file, from the configured address.
  2. It posts (POST) a report, **only if you set a report address**. After new items are added, the report contains the date and the words and patterns added. At the end of a review session (at most once an hour), it contains the number of cards reviewed today and yesterday and the number of cards due. It never contains the content of your notes.
- It keeps three synced lists in plugin storage: processed dates, added words and added patterns. They are used to avoid duplicates.

### Development
```bash
npm install
npm run dev     # serves the plugin at http://localhost:8080
```
In RemNote: Settings → Plugins → Build → Develop from localhost → `http://localhost:8080`.
