/* Six rôles, une page interdite chacun. L'application ne l'ouvre pas, et le serveur, appelé sans elle avec la même session,
   refuse aussi : c'est lui qui garde. La même demande, faite par qui en a le droit, n'est pas refusée : le refus vient du rôle. */
import { expect, test } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';
import type { Compte } from './outils';

const BH = 'benin_hr.api';
const UF = 'university_finance.api';
const SAISIE = { beneficiary: 'RF-G26-INCONNU', year: 2027, month: 8, lines: [] };

const INTERDITS: {
  role: string;
  compte: Compte;
  page: string;
  titre: RegExp;
  methode: string;
  params?: Record<string, string>;
  corps?: Record<string, unknown>;
  admis: Compte;
}[] = [
  {
    role: 'le salarié',
    compte: 'salarie',
    page: '/paie/controle?mois=2027-08',
    titre: /Contrôle/,
    methode: `${BH}.payroll_payment.get_month_control`,
    params: { period_year: '2027', period_month: '08' },
    admis: 'gestpaie',
  },
  {
    role: 'le responsable d’équipe',
    compte: 'responsable',
    page: '/paie?mois=2027-08',
    titre: /Paie du mois/,
    methode: `${BH}.payroll_cycle.get_cycle`,
    params: { period_year: '2027', period_month: '08' },
    admis: 'gestpaie',
  },
  {
    role: 'la gestion RH',
    compte: 'gestrh',
    page: '/cloture?exercice=2025-2026',
    titre: /exercice/i,
    methode: `${UF}.year_end.get_year_end`,
    params: { fiscal_year: '2025-2026' },
    admis: 'compta',
  },
  {
    role: 'la paie',
    compte: 'gestpaie',
    page: '/scolarite/retards',
    titre: /retard/i,
    methode: `${UF}.scolarite_lecture.list_overdue`,
    admis: 'compta',
  },
  {
    role: 'la finance',
    compte: 'compta',
    page: '/comptes',
    titre: /Comptes/,
    methode: `${BH}.accounts.find_accounts`,
    params: { text: 'Rf-g' },
    admis: 'admin',
  },
  {
    role: 'la direction',
    compte: 'direction',
    page: '/vacataires/saisie',
    titre: /heures/i,
    methode: `${BH}.vacation_service.save_service_state`,
    corps: SAISIE,
    admis: 'gestrh',
  },
];

for (const { role, compte, page, titre, methode, params, corps, admis } of INTERDITS)
  test(`[T04] ${role} : ${page.split('?')[0]} lui est fermée, par l’application et par le serveur`, async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ecran = await ouvrir(browser, RH, compte, page);
    await expect(ecran).toHaveURL(/\/acces-refuse$/);
    await expect(ecran.getByRole('heading', { name: 'Espace réservé aux RH' })).toBeVisible();
    await expect(ecran.getByRole('heading', { name: titre })).toHaveCount(0);

    const demander = async (qui: Compte) => {
      const base = await Base.ouvrir(qui);
      const code = corps ? await base.essayer(methode, corps) : await base.sonder(methode, params);
      await base.fermer();
      return code;
    };
    expect(await demander(compte), `${compte} : ${methode}`).toBe(403);
    const permis = await demander(admis);
    if (corps) expect(permis, `${admis} : ${methode}`).not.toBe(403);
    else expect(permis, `${admis} : ${methode}`).toBe(200);
  });
