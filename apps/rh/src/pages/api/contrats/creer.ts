import type { APIRoute } from 'astro';
import { createContract, repondre, repondreRefus } from '@emela/shared/rh-data';
import type { ContractInput } from '@emela/shared/rh-data';

export const prerender = false;

const TYPES = new Set(['CDI', 'CDD', 'Temps partiel', 'Apprentissage', 'Etranger']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Création ou renouvellement d'un contrat. Il naît en « Brouillon » ; les règles
 *  (terme du CDD, durée, filiation) sont celles du back. */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  if (!body?.employee) return repondre({ error: 'Choisissez un salarié.' }, 400);
  if (!TYPES.has(body.contract_type)) return repondre({ error: 'Choisissez un type de contrat.' }, 400);
  if (!DATE.test(body.start_date ?? '')) return repondre({ error: 'Indiquez la date de début.' }, 400);
  if (body.end_date && !DATE.test(body.end_date)) return repondre({ error: 'La date de fin est invalide.' }, 400);
  // Des chiffres seuls : « 250.000 » vaudrait 250 une fois lu comme un nombre.
  const salaire = /^\d+$/.test(String(body.base_salary ?? '')) ? Number(body.base_salary) : 0;
  if (salaire <= 0) {
    return repondre(
      { error: 'Indiquez le salaire de base mensuel en francs CFA, en chiffres, sans point ni virgule.' },
      400,
    );
  }
  const essai = Number(body.probation_duration_months || 0);
  if (!Number.isInteger(essai) || essai < 0) {
    return repondre({ error: 'La durée d’essai est un nombre entier de mois.' }, 400);
  }

  const contrat: ContractInput = {
    employee: String(body.employee),
    contract_type: body.contract_type,
    start_date: body.start_date,
    end_date: body.end_date || undefined,
    // 0 = « pas précisée » : le back applique la durée prévue pour le type.
    probation_duration_months: essai,
    payroll_profile: body.payroll_profile ? String(body.payroll_profile).trim() : undefined,
    base_salary: salaire,
    parent_contract: body.parent_contract ? String(body.parent_contract) : undefined,
  };
  try {
    return repondre(await createContract(contrat), 201);
  } catch (e) {
    return repondreRefus(e, 'api/contrats/creer', 'Le contrat n’a pas été enregistré.');
  }
};
