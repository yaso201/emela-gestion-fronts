import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Back-office RH & Paie (SIRH). Audience : équipe RH multi-profils
// (manager, gestionnaire RH, paie, finance, direction, admin).
// La nav et le contenu s'adaptent au rôle actif.
//
// SSR (output: 'server') : frontmatter exécuté PAR REQUÊTE (session propagée au
// back benin_hr, cf. DEPLOYMENT.md).
//
// Servi par notre serveur, avec Node, et non par Cloudflare : aucun salaire ne passe chez un tiers (DEC-347, DEC-378).

// L'adresse où l'on ouvre cette application, fixée à la construction. Sans elle, l'application ne croit ni l'en-tête
// `Host` ni `X-Forwarded-Proto`, et prend ses propres formulaires pour ceux d'un autre site.
const adresse = new URL(process.env.EMELA_ADRESSE || 'http://127.0.0.1:4322');
// La page de paiement a la sienne (MANDAT-G23) : nginx n'y laisse passer qu'elle.
const adresses = [
  adresse,
  ...(process.env.EMELA_ADRESSE_PAIEMENT ? [new URL(process.env.EMELA_ADRESSE_PAIEMENT)] : []),
];

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone', bodySizeLimit: 12 * 1024 * 1024 }),
  security: {
    allowedDomains: adresses.map((a) => ({
      protocol: a.protocol.slice(0, -1),
      hostname: a.hostname,
      ...(a.port && { port: a.port }),
    })),
  },
});
