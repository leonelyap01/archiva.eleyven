/* eslint-disable no-console */
/**
 * Génère une paire de clés VAPID pour les notifications push (Web Push).
 * À placer dans le .env (ou les secrets de l'hébergeur) : WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY.
 * Changer de clés invalide les abonnements existants (les utilisateurs réactivent le push).
 */
import { generateVapidKeys } from '../modules/mobile/web-push';

const keys = generateVapidKeys();
console.log(`WEB_PUSH_PUBLIC_KEY=${keys.publicKey}`);
console.log(`WEB_PUSH_PRIVATE_KEY=${keys.privateKey}`);
