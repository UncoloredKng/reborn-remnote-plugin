import {
  AppEvents,
  declareIndexPlugin,
  type ReactRNPlugin,
  type Rem,
  type RichTextInterface,
} from '@remnote/plugin-sdk';
import '../style.css';
import '../index.css';

/**
 * Reborn — Mots du jour (prototype)
 *
 * À chaque ouverture de RemNote (ordi ou mobile) :
 * 1. récupère la liste des mots du jour (JSON) à l'adresse réglée dans les paramètres ;
 * 2. crée les flashcards dans le document « Mots du jour » (coréen ⇄ français), sans doublon ;
 * 3. envoie la liste des mots ajoutés à l'adresse de rapport, si elle est réglée.
 *
 * Le bilan des révisions est lourd : il n'est calculé que par la commande « où en sont mes 50 cartes ? »
 * ou en fin de session de révision (au plus une fois par heure, si l'adresse de rapport est réglée).
 *
 * Format attendu (les 7 derniers jours ; l'ancien format { date, words } reste accepté) :
 * { "days": [ { "date": "2026-12-22",
 *               "words": [ { "ko": "인식", "fr": "perception, prise de conscience", "example": "...", "level": 4 } ],
 *               "grammar": { "form": "-는 데다가", "meaning": "en plus de…", "rule": "...", "clozes": ["비가 오는 {{데다가}} 바람도 분다."] } } ] }
 */

const DOC_NAME = 'Mots du jour';
const DONE_KEY = 'reborn-done-dates'; // dates déjà traitées (synchronisé entre appareils)
const ADDED_KEY = 'reborn-added-words'; // mots déjà ajoutés (synchronisé)

type Word = { ko: string; fr: string; example?: string; level?: number };
/** Grammaire du jour : une carte règle (form ↔ meaning) et une carte à trou par phrase ({{…}} = le trou). */
type Grammar = { form: string; meaning: string; rule?: string; clozes?: string[] };
type Daily = { date: string; words?: Word[]; grammar?: Grammar };
/** Nouveau format : les 7 derniers jours, pour rattraper les jours où RemNote n'a pas été ouvert. */
type WordsFile = { days: Daily[] } | Daily;
const GRAMMAR_HEADING = 'Grammaire';
const GRAMMAR_KEY = 'reborn-added-grammar'; // formes de grammaire déjà ajoutées (synchronisé)

const DEFAULT_WORDS_URL = 'https://raw.githubusercontent.com/UncoloredKng/reborn-remnote-plugin/main/words/mots-du-jour.json'; // liste mise à jour chaque matin par Reborn (en dev : mettre mots-du-jour.json)
const DEFAULT_PARENT = 'Korean'; // document qui contient « Mots du jour »
const MOVED_KEY = 'reborn-doc-moved';
const DEFAULT_SCOPE = 'Korean'; // documents comptés pour les cartes dues (Korean contient Korean Random List, Level…, Kr-…)
const STATS_MIN_INTERVAL_MS = 60 * 60 * 1000; // bilan automatique : une fois par heure au plus
const DEFAULT_DAY_START_HOUR = 4; // heure de bascule de la journée de révision

function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Le document « Mots du jour » vit dans le document parent réglé (Korean par défaut). */
async function getOrCreateDoc(plugin: ReactRNPlugin): Promise<Rem | undefined> {
  const parentName = ((await plugin.settings.getSetting<string>('parent-doc')) || DEFAULT_PARENT).trim();
  const parent = parentName ? await findDocByName(plugin, parentName) : undefined;
  const existing =
    (parent && (await plugin.rem.findByName([DOC_NAME], parent._id))) || (await plugin.rem.findByName([DOC_NAME], null));
  if (existing) {
    // Rangement automatique une seule fois : si tu le déplaces ensuite à la main, le plugin le laisse où il est
    if (parent && existing.parent !== parent._id && !(await plugin.storage.getSynced<boolean>(MOVED_KEY))) {
      await existing.setParent(parent);
      await plugin.storage.setSynced(MOVED_KEY, true);
    }
    return existing;
  }
  const doc = await plugin.rem.createRem();
  if (!doc) return undefined;
  await doc.setText([DOC_NAME]);
  await doc.setIsDocument(true);
  if (parent) await doc.setParent(parent);
  return doc;
}

/** Transforme « 비가 오는 {{데다가}} 바람도 분다. » en texte riche RemNote avec un trou (cloze). */
function clozeRichText(sentence: string, idBase: string): RichTextInterface {
  const out: RichTextInterface = [];
  const re = /\{\{(.+?)\}\}/g;
  let last = 0;
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sentence))) {
    if (m.index > last) out.push(sentence.slice(last, m.index));
    out.push({ i: 'm', text: m[1], cId: `${idBase}-${n++}` });
    last = m.index + m[0].length;
  }
  if (last < sentence.length) out.push(sentence.slice(last));
  return out;
}

async function getOrCreateChild(plugin: ReactRNPlugin, name: string, parent: Rem): Promise<Rem> {
  let r = await plugin.rem.findByName([name], parent._id);
  if (!r) {
    r = await plugin.rem.createRem();
    if (!r) throw new Error(`Impossible de créer la rubrique « ${name} »`);
    await r.setText([name]);
    await r.setParent(parent);
  }
  return r;
}

/** Ajoute les mots et la grammaire d'une journée, sans doublon. Renvoie ce qui a été créé. */
async function addDay(plugin: ReactRNPlugin, daily: Daily): Promise<string[]> {
  const addedWords = new Set((await plugin.storage.getSynced<string[]>(ADDED_KEY)) ?? []);
  const addedGrammar = new Set((await plugin.storage.getSynced<string[]>(GRAMMAR_KEY)) ?? []);
  const words = (daily.words ?? []).filter((w) => w.ko?.trim() && !addedWords.has(w.ko.trim()));
  const g = daily.grammar;
  const grammarNew = !!g?.form?.trim() && !addedGrammar.has(g.form.trim());
  if (!words.length && !grammarNew) return []; // rien de neuf : on ne crée même pas la rubrique datée

  const doc = await getOrCreateDoc(plugin);
  if (!doc) throw new Error('Impossible de créer le document « Mots du jour »');
  const day = await getOrCreateChild(plugin, daily.date, doc); // une rubrique par date

  const created: string[] = [];
  for (const w of words) {
    const key = w.ko.trim();
    const rem = await plugin.rem.createRem();
    if (!rem) continue;
    await rem.setText([key]);
    await rem.setBackText([w.fr]);
    await rem.setParent(day);
    await rem.setPracticeDirection('both'); // coréen → français et français → coréen
    if (w.example) {
      const ex = await plugin.rem.createRem();
      if (ex) {
        await ex.setText([`예: ${w.example}`]);
        await ex.setParent(rem);
        await ex.setEnablePractice(false);
      }
    }
    addedWords.add(key);
    created.push(`${key} (${w.fr})`);
  }
  await plugin.storage.setSynced(ADDED_KEY, Array.from(addedWords));

  if (g && grammarNew) {
    const form = g.form.trim();
    const section = await getOrCreateChild(plugin, GRAMMAR_HEADING, day);
    const ruleCard = await plugin.rem.createRem();
    if (ruleCard) {
      await ruleCard.setText([form]);
      await ruleCard.setBackText([g.meaning]);
      await ruleCard.setParent(section);
      await ruleCard.setPracticeDirection('both'); // forme ↔ sens
      if (g.rule) {
        const rule = await plugin.rem.createRem();
        if (rule) {
          await rule.setText([g.rule]);
          await rule.setParent(ruleCard);
          await rule.setEnablePractice(false); // la règle est un rappel, pas une carte
        }
      }
    }
    for (const [i, sentence] of (g.clozes ?? []).entries()) {
      if (!/\{\{.+?\}\}/.test(sentence)) continue; // pas de trou : pas de carte
      const c = await plugin.rem.createRem();
      if (!c) continue;
      await c.setText(clozeRichText(sentence, `reborn-${daily.date}-${i}`));
      await c.setParent(section);
    }
    addedGrammar.add(form);
    await plugin.storage.setSynced(GRAMMAR_KEY, Array.from(addedGrammar));
    created.push(`grammaire ${form}`);
  }
  return created;
}

/** Lit le fichier de mots, ancien ou nouveau format, trié du plus ancien au plus récent. */
function readDays(file: WordsFile): Daily[] {
  const days = 'days' in file && Array.isArray(file.days) ? file.days : [file as Daily];
  return days.filter((d) => d && typeof d.date === 'string').sort((a, b) => a.date.localeCompare(b.date));
}

// Certaines versions de RemNote n'exposent pas toutes les méthodes du SDK : on retombe sur une valeur par défaut
async function safeCall<T>(obj: unknown, name: string, fallback: T): Promise<T> {
  const fn = (obj as Record<string, unknown>)[name];
  if (typeof fn !== 'function') return fallback;
  try {
    const v = await (fn as () => Promise<T>).call(obj);
    return v === undefined ? fallback : v;
  } catch {
    return fallback;
  }
}

/** Début de la « journée » de révision (comme RemNote, qui ne change pas de jour à minuit). */
async function dayStart(plugin: ReactRNPlugin, offsetDays = 0): Promise<number> {
  const hour = Number(await plugin.settings.getSetting<number>('day-start-hour')) || 0;
  const d = new Date();
  if (d.getHours() < hour) d.setDate(d.getDate() - 1); // avant l'heure de bascule : on est encore « hier »
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d.getTime();
}

/** Trouve un document par son titre, même mis en forme (ex. « **Korean** » en gras) et à n'importe quel niveau. */
async function findDocByName(plugin: ReactRNPlugin, name: string): Promise<Rem | undefined> {
  const exact = await plugin.rem.findByName([name], null);
  if (exact) return exact;
  const target = name.trim().toLowerCase();
  const hits = await plugin.search.search([name], undefined, { numResults: 50 });
  let fallback: Rem | undefined;
  for (const r of hits) {
    const text = (await plugin.richText.toString(r.text ?? [])).trim().toLowerCase();
    if (text !== target) continue;
    if (await safeCall(r, 'isDocument', false)) return r;
    fallback ??= r;
  }
  return fallback;
}

/** Ids de tous les rems des documents comptés (réglage « Documents comptés », séparés par des virgules). */
async function scopeRemIds(plugin: ReactRNPlugin): Promise<{ ids: Set<string>; missing: string[]; label: string }> {
  const raw = (await plugin.settings.getSetting<string>('scope-docs')) || DEFAULT_SCOPE;
  const names = raw.split(',').map((n) => n.trim()).filter(Boolean);
  const ids = new Set<string>();
  const missing: string[] = [];
  for (const name of names) {
    const doc = await findDocByName(plugin, name);
    if (!doc) {
      missing.push(name);
      continue;
    }
    ids.add(doc._id);
    for (const r of await doc.getDescendants()) ids.add(r._id);
  }
  return { ids, missing, label: names.join(', ') };
}

async function reviewStats(plugin: ReactRNPlugin) {
  const cards = await plugin.card.getAll();
  const t0 = await dayStart(plugin, 0);
  const y0 = await dayStart(plugin, -1);
  const now = Date.now();
  const scope = await scopeRemIds(plugin);

  // Cartes révisées (et non passages) : une carte compte une fois par jour, comme le « 50 cartes » de RemNote
  let todayCount = 0;
  let yesterdayCount = 0;
  const seen = new Set<string>();
  const dueCards: typeof cards = [];
  for (const c of cards) {
    if (seen.has(c._id)) continue;
    seen.add(c._id);
    if (c.nextRepetitionTime !== undefined && c.nextRepetitionTime <= now) dueCards.push(c);
    let inToday = false;
    let inYesterday = false;
    for (const r of c.repetitionHistory ?? []) {
      if (r.score === 0.01) continue; // « trop tôt » : pas une vraie révision
      const t = typeof r.date === 'number' ? r.date : new Date(r.date).getTime();
      if (t >= t0) inToday = true;
      else if (t >= y0) inYesterday = true;
    }
    if (inToday) todayCount++;
    if (inYesterday) yesterdayCount++;
  }

  // Même filtre que RemNote : rem existant, entraînement activé, sens de la carte actif
  const remOk = new Map<string, { enabled: boolean; dir: string } | null>();
  let due = 0;
  let dueScope = 0;
  let noRem = 0;
  for (const c of dueCards) {
    let info = remOk.get(c.remId);
    if (info === undefined) {
      let rem: Rem | undefined;
      try {
        rem = c.remId ? await c.getRem() : undefined;
      } catch {
        rem = undefined; // rem introuvable (supprimé) : RemNote ne la compte pas
      }
      if (!rem) noRem++;
      info = rem ? { enabled: await safeCall(rem, 'getEnablePractice', true), dir: await safeCall(rem, 'getPracticeDirection', 'both') } : null;
      remOk.set(c.remId, info);
    }
    if (!info || !info.enabled || info.dir === 'none') continue;
    if (c.type === 'forward' && info.dir === 'backward') continue;
    if (c.type === 'backward' && info.dir === 'forward') continue;
    due++;
    if (scope.ids.has(c.remId)) dueScope++;
  }
  return {
    date: localDate(new Date(t0)),
    reviewedToday: todayCount,
    reviewedYesterday: yesterdayCount,
    scope: scope.label,
    scopeMissing: scope.missing,
    dueScope,
    due,
    dueRaw: dueCards.length,
    dueNoRem: noRem,
    totalCards: cards.length,
  };
}

async function report(plugin: ReactRNPlugin, payload: unknown) {
  const url = await plugin.settings.getSetting<string>('report-url');
  if (!url) return;
  await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
}

async function sync(plugin: ReactRNPlugin, manual = false) {
  const today = localDate();
  try {
    const done = new Set((await plugin.storage.getSynced<string[]>(DONE_KEY)) ?? []);
    const url = (await plugin.settings.getSetting<string>('words-url')) || DEFAULT_WORDS_URL;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`mots du jour : HTTP ${res.status}`);
    const created: string[] = [];
    for (const day of readDays((await res.json()) as WordsFile)) {
      // Date absente ou « TEST » : on range sous la date du jour (heure locale)
      if (!day.date.trim() || day.date.trim().toUpperCase() === 'TEST') day.date = today;
      if (day.date > today) continue; // jamais de jour à venir
      if (done.has(day.date) && !manual) continue; // déjà traité (les doublons de mots sont de toute façon évités)
      created.push(...(await addDay(plugin, day)));
      done.add(day.date);
    }
    await plugin.storage.setSynced(DONE_KEY, Array.from(done).sort().slice(-60));
    // Pas de reviewStats ici : trop lourd à l'ouverture (une requête par carte due)
    if (created.length) await report(plugin, { type: 'snapshot', date: today, added: created });
    if (created.length) await plugin.app.toast(`Reborn : ${created.length} ajout(s) → ${created.join(', ')}`);
    else if (manual) await plugin.app.toast('Reborn : rien de nouveau.');
  } catch (e) {
    console.error('[Reborn]', e);
    if (manual) await plugin.app.toast(`Reborn : erreur — ${(e as Error).message}`);
  }
}

async function onActivate(plugin: ReactRNPlugin) {
  await plugin.settings.registerStringSetting({
    id: 'words-url',
    title: 'Adresse des mots du jour (JSON)',
    defaultValue: DEFAULT_WORDS_URL,
  });
  await plugin.settings.registerStringSetting({
    id: 'parent-doc',
    title: 'Document qui contient « Mots du jour »',
    defaultValue: DEFAULT_PARENT,
  });
  await plugin.settings.registerStringSetting({
    id: 'scope-docs',
    title: 'Documents comptés (séparés par des virgules)',
    defaultValue: DEFAULT_SCOPE,
  });
  await plugin.settings.registerNumberSetting({
    id: 'day-start-hour',
    title: 'Heure de début de la journée de révision (0-23)',
    defaultValue: DEFAULT_DAY_START_HOUR,
  });
  await plugin.settings.registerStringSetting({
    id: 'report-url',
    title: 'Adresse du rapport (POST, optionnel)',
    defaultValue: '',
  });

  await plugin.app.registerCommand({
    id: 'reborn-sync',
    name: 'Reborn : ajouter les mots du jour maintenant',
    action: () => sync(plugin, true),
  });
  await plugin.app.registerCommand({
    id: 'reborn-stats',
    name: 'Reborn : où en sont mes 50 cartes ?',
    action: async () => {
      const s = await reviewStats(plugin);
      await plugin.app.toast(
        `Aujourd'hui ${s.reviewedToday}/50 · hier ${s.reviewedYesterday} · ${s.scope} : ${s.dueScope} dues · base : ${s.due} dues (brut : ${s.dueRaw}, sans rem : ${s.dueNoRem})` +
          (s.scopeMissing.length ? ` · introuvable : ${s.scopeMissing.join(', ')}` : ''),
      );
    },
  });

  // Fin de session de révision : renvoyer le bilan, au plus une fois par heure et seulement si une adresse est réglée
  let lastStatsAt = 0;
  plugin.event.addListener(AppEvents.QueueExit, undefined, async () => {
    try {
      if (!(await plugin.settings.getSetting<string>('report-url'))) return;
      if (Date.now() - lastStatsAt < STATS_MIN_INTERVAL_MS) return;
      lastStatsAt = Date.now();
      await report(plugin, { type: 'queue-exit', ...(await reviewStats(plugin)) });
    } catch (e) {
      console.error('[Reborn]', e);
    }
  });

  // Au lancement : ranger le document s'il le faut, puis synchroniser
  setTimeout(async () => {
    try {
      await getOrCreateDoc(plugin);
    } catch (e) {
      console.error('[Reborn]', e);
    }
    await sync(plugin);
  }, 3000);
}

async function onDeactivate(_: ReactRNPlugin) {}

declareIndexPlugin(onActivate, onDeactivate);
