/* Les refus de Frappe et de HRMS, dans les deux langues où le serveur les dit. Un site en français reçoit leur traduction :
   la page doit dire la même phrase que sur un site en anglais. Les textes sont ceux que livrent Frappe 15.103.2 et
   HRMS 15.58.5. `EMELA_BENCH=<dossier du bench>` vérifie en plus qu'ils n'ont pas changé. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../packages/shared/src/erreurs.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { direEnFrancais } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

/** Notre phrase → [texte de Frappe, sa traduction livrée]. */
const REFUS = {
  'Vous avez déjà une demande de congé sur tout ou partie de ces dates.': [
    [
      'Employee {0} has already applied for {1} between {2} and {3} : {4}',
      "L'employé {0} a déjà postulé pour {1} entre {2} et {3} : {4}",
    ],
  ],
  'Votre solde ne couvre pas cette demande.': [
    ['Insufficient leave balance for Leave Type {0}', 'Solde de sortie insuffisant pour quitter le type {0}'],
  ],
  'Aucun droit à congé n’est ouvert pour ces dates.': [
    [
      'Application period cannot be outside leave allocation period',
      "La période de la demande ne peut pas être hors de la période d'allocation de congé",
    ],
  ],
  'La demande est à cheval sur deux périodes de droits : faites deux demandes.': [
    [
      'Application period cannot be across two allocation records',
      "La période de demande ne peut pas être sur deux périodes d'allocations",
    ],
    [
      'Leave Application period cannot be across two non-consecutive leave allocations {0} and {1}.',
      'La période de demande de congé ne peut pas dépasser deux allocations de congés non consécutives {0} et {1}.',
    ],
  ],
  'Ces jours sont déjà chômés : aucun congé à poser.': [
    [
      'The day(s) on which you are applying for leave are holidays. You need not apply for leave.',
      'Le(s) jour(s) pour le(s)quel(s) vous demandez un congé sont des jour(s) férié(s). Vous n’avez pas besoin d’effectuer de demande.',
    ],
  ],
  'La date de fin est avant la date de début.': [
    ['To Date cannot be before From Date', 'La date de fin ne peut être antérieure à la date de début'],
  ],
  'Ce type de congé est limité à 5 jours d’affilée.': [
    ['Leave of type {0} cannot be longer than {1}', 'Les Congés de type {0} ne peuvent pas être plus long que {1}'],
    ['Leave of type {0} cannot be longer than {1}.', 'Le congé de type {0} ne peut pas être plus long que {1}.'],
  ],
  'Un congé déjà passé ne se demande pas ici : adressez-vous aux RH.': [
    [
      'Only users with the {0} role can create backdated leave applications',
      'Seuls les utilisateurs avec le rôle {0} peuvent créer des demandes de congé antidatées',
    ],
    [
      'Backdated Leave Application is restricted. Please set the {} in {}',
      'La demande de congé rétrodatée est restreinte. Veuillez définir {} dans {}',
    ],
  ],
  'La paie de cette période est déjà faite : adressez-vous aux RH.': [
    [
      'Salary already processed for period between {0} and {1}, Leave application period cannot be between this date range.',
      'Salaire déjà traité pour la période entre {0} et {1}, La période de demande de congé ne peut pas être entre cette plage de dates.',
    ],
  ],
  'Le calendrier des congés n’est pas encore relié à l’université : le logiciel le relie cette nuit. Demain, si rien n’a changé, prévenez l’administrateur.':
    [
      [
        'Optional Holiday List not set for leave period {0}',
        "Une liste de vacances facultative n'est pas définie pour la période de congé {0}",
      ],
      ['{0} is not in Optional Holiday List', "{0} n'est pas dans la liste des jours fériés facultatifs"],
      ['Please set the Holiday List.', 'Veuillez définir la liste des Fêtes.'],
    ],
  'Le nouveau mot de passe est trop facile à deviner : allongez-le, évitez les mots courants, les suites et les dates.':
    [
      ['A word by itself is easy to guess.', 'Un mot unique est facile à deviner.'],
      [
        'Avoid dates and years that are associated with you.',
        'Évitez les dates et les années qui sont associées avec vous.',
      ],
      ['Avoid recent years.', 'Éviter les années récentes.'],
      [
        'Avoid sequences like abc or 6543 as they are easy to guess',
        'Évitez les séquences comme abc ou 6543 car elles sont faciles à deviner',
      ],
      ['Avoid years that are associated with you.', 'Évitez les années qui vous sont associées.'],
      ['Better add a few more letters or another word', 'Mieux vaut ajouter quelques lettres ou un autre mot'],
      ['Common names and surnames are easy to guess.', 'Noms et prénoms communs sont faciles à deviner.'],
      ["Let's avoid repeated words and characters", 'Évitons les mots et les caractères répétés'],
      ['Make use of longer keyboard patterns', 'Faire usage de plus des modèles de clavier'],
      ['Repeats like "aaa" are easy to guess', 'Les répétitions comme "aaa" sont faciles à deviner'],
      [
        'Repeats like "abcabcabc" are only slightly harder to guess than "abc"',
        'Les répétitions comme "ABCABCABC" sont seulement un peu plus difficiles à deviner que "abc"',
      ],
      ['This is a top-10 common password.', 'C’est un mot de passe commun dans le top-10.'],
      ['This is a very common password.', 'C’est un mot de passe très commun.'],
      ['This is similar to a commonly used password.', 'C’est similaire à un mot de passe couramment utilisé.'],
      [
        'Try to use a longer keyboard pattern with more turns',
        "Essayez d'utiliser un motif de clavier avec plus de tours",
      ],
      [
        "Predictable substitutions like '@' instead of 'a' don't help very much.",
        "Les substitutions prévisibles comme '@' au lieu de 'a' n’aident pas beaucoup.",
      ],
      ["Capitalization doesn't help very much.", 'La capitalisation ne contribue pas beaucoup.'],
      ['Use a few words, avoid common phrases.', 'Utiliser quelques mots, éviter les phrases courantes.'],
    ],
  'Votre compte n’a pas le droit de faire cela.': [
    ['Insufficient Permission for {0}', 'Autorisation Insuffisante Pour {0}'],
    ['Not Permitted', 'Non Autorisé'],
    ['Not permitted', 'Pas permis'],
    ['Not permitted to view {0}', 'Non autorisé à afficher {0}'],
    ['User {0} does not have access to this document', 'L&#39;utilisateur {0} n&#39;a pas accès à ce document.'],
    [
      'User {0} does not have doctype access via role permission for document {1}',
      'L&#39;utilisateur {0} n&#39;a pas d&#39;accès au type de document via l&#39;autorisation de rôle pour le document {1}.',
    ],
    [
      "You are not allowed to access this {0} record because it is linked to {1} '{2}' in field {3}",
      "Vous n&#39;êtes pas autorisé à accéder à cet enregistrement {0} car il est lié à {1} '{2}' dans le champ {3}",
    ],
    ['You are not permitted to access this page.', "Vous n'êtes pas autorisé à accéder à cette page."],
    [
      'You do not have enough permissions to access this resource. Please contact your manager to get access.',
      "Vous ne disposez pas de suffisamment d'autorisations pour accéder à cette ressource. Veuillez contacter votre responsable pour obtenir l'accès.",
    ],
    [
      'You do not have enough permissions to complete the action',
      "Vous ne disposez pas de suffisamment d'autorisations pour compléter l'action",
    ],
  ],
  'Une des valeurs saisies n’existe pas.': [['Could not find {0}', 'Impossible de trouver {0}']],
  'Il manque une information obligatoire.': [
    ['Error: Value missing for {0}: {1}', 'Erreur: Valeur absente pour {0}: {1}'],
    ['Mandatory field: {0}', 'Champ obligatoire : {0}'],
    ['Mandatory fields required in table {0}, Row {1}', 'Champs Obligatoires Requis dans la table {0}, Ligne {1}'],
    ['Mandatory fields required in {0}', 'Champs Obligatoires Requis : {0}'],
    ['Value missing for', 'Valeur manquante pour'],
  ],
};
const remplir = (texte) => texte.replace(/\{\d*\}/g, '5');

for (const [phrase, textes] of Object.entries(REFUS))
  test(phrase, () => {
    for (const texte of textes.flat()) assert.equal(direEnFrancais(remplir(texte)), phrase, texte);
  });

test('ce que dit notre serveur passe tel quel', () => {
  for (const dit of [
    'Vous n’êtes pas autorisé à accéder à ce bulletin.',
    'Le salaire de base du contrat est obligatoire.',
    'Un CDD a un dernier jour : donnez-le.',
    'Cette retenue ne se corrige plus : elle est arrêtée.',
  ])
    assert.equal(direEnFrancais(dit), dit);
});

test('les traductions livrées n’ont pas changé', { skip: !process.env.EMELA_BENCH }, () => {
  const livre = ['frappe/frappe/locale/fr.po', 'hrms/hrms/translations/fr.csv']
    .map((f) => readFileSync(`${process.env.EMELA_BENCH}/apps/${f}`, 'utf8'))
    .join('\n')
    .replace(/"\n"/g, '')
    .replace(/\\"|""/g, '"');
  for (const [, traduit] of Object.values(REFUS).flat()) assert.ok(livre.includes(traduit), traduit);
});
