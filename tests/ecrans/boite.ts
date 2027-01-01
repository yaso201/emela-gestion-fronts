/* Une boîte aux lettres sur la machine, pour les parcours qui font partir un courriel. Le serveur y mène quand les
   données sont posées avec `--courriel` (banc/donnees.py). */
import { createServer } from 'node:net';

/** Le texte d'un courriel, ses parties remises en clair. */
function enClair(brut: string): string {
  return brut
    .split(/\r?\n--[^\r\n]+/)
    .map((partie) => {
      const [entete, ...corps] = partie.split(/\r?\n\r?\n/);
      const texte = corps.join('\n\n');
      if (/encoding: base64/i.test(entete)) return Buffer.from(texte.replace(/\s/g, ''), 'base64').toString();
      return texte.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    })
    .join('\n');
}
export interface Boite {
  courriels: { pour: string; texte: string }[];
  fermer: () => Promise<void>;
}
export const ouvrirBoite = (): Promise<Boite> =>
  new Promise((pret, rate) => {
    const courriels: Boite['courriels'] = [];
    const boite = createServer((prise) => {
      let recu = '';
      let pour = '';
      let corps = false;
      prise.write('220 essai\r\n');
      prise.on('data', (morceau) => {
        recu += morceau.toString();
        if (corps) {
          if (!recu.includes('\r\n.\r\n')) return;
          courriels.push({ pour, texte: enClair(recu.split('\r\n.\r\n')[0]) });
          corps = false;
          recu = '';
          prise.write('250 ok\r\n');
          return;
        }
        while (recu.includes('\r\n') && !corps) {
          const [ligne] = recu.split('\r\n', 1);
          recu = recu.slice(ligne.length + 2);
          if (/^RCPT/i.test(ligne)) pour = (/<(.+)>/.exec(ligne) ?? [])[1] ?? '';
          if (/^DATA/i.test(ligne)) {
            corps = true;
            prise.write('354 oui\r\n');
          } else if (/^QUIT/i.test(ligne)) prise.end('221 fin\r\n');
          else prise.write('250 ok\r\n');
        }
      });
      prise.on('error', () => undefined);
    });
    const fermer = () => new Promise<void>((clos) => boite.close(() => clos()));
    boite
      .on('error', rate)
      .listen(Number(process.env.EMELA_BOITE ?? 8025), '127.0.0.1', () => pret({ courriels, fermer }));
  });
