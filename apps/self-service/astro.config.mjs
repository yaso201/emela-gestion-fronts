import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Espace personnel RH (self-service salarié).
// Audience : un employé connecté qui gère ses propres congés, bulletins,
// documents et demandes. Distinct de `management` (back-office 3 rôles).
//
// SSR (output: 'server') : le frontmatter `await getX()` s'exécute PAR REQUÊTE,
// propageant la session de l'utilisateur au back benin_hr (cf. DEPLOYMENT.md).
//
// Servi par notre serveur, avec Node, et non par Cloudflare : aucun salaire ne passe chez un tiers (DEC-347, DEC-378).

// L'adresse où l'on ouvre cette application, fixée à la construction. Sans elle, l'application ne croit ni l'en-tête
// `Host` ni `X-Forwarded-Proto`, et prend ses propres formulaires pour ceux d'un autre site.
const adresse = new URL(process.env.EMELA_ADRESSE || 'http://127.0.0.1:4321');

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone', bodySizeLimit: 12 * 1024 * 1024 }),
  security: {
    allowedDomains: [
      {
        protocol: adresse.protocol.slice(0, -1),
        hostname: adresse.hostname,
        ...(adresse.port && { port: adresse.port }),
      },
    ],
  },
});
