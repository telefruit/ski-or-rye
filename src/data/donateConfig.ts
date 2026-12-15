export type DonateTierId = 'punsch' | 'jagertee' | 'schirmbar';

export interface DonateTier {
  id: DonateTierId;
  emoji: string;
  label: string;
  priceHint: string;
  amountEur: number;
  tagline: string;
  cheersQuip: string;
}

/**
 * Zentrale PayPal-Konfiguration für den „Spendier uns einen Jagertee!“-Button.
 * Unterstützt wahlweise:
 *  - `paypalMeHandle`: Dein PayPal.me-Nutzername (z. B. 'deinname' -> öffnet automatisch
 *    https://www.paypal.com/paypalme/deinname/5EUR passend zur gewählten Runde!)
 *  - `paypalEmail`: Deine PayPal-E-Mail-Adresse (öffnet den offiziellen PayPal-Spendendialog
 *    mit vorausgefülltem EUR-Betrag und Verwendungszweck)
 *  - `url`: Beliebiger direkter PayPal-Donate-Link (z. B. hosted_button_id)
 */
export const DONATE_CONFIG = {
  paypalMeHandle: '',
  paypalEmail: '',
  url: 'https://www.paypal.biz/axtmannmedien',
  providerLabel: 'PayPal (Axtmann Medien)',
};

export const DONATE_TIERS: DonateTier[] = [
  {
    id: 'punsch',
    emoji: '☕',
    label: '1× Kinderpunsch',
    priceHint: '3 €',
    amountEur: 3,
    tagline: 'Für warme Finger am ESP32-Lötkolben',
    cheersQuip:
      '☕ Prost Kinderpunsch! Der Lötkolben glüht wieder und das Board schnurrt wie ein Kätzchen.',
  },
  {
    id: 'jagertee',
    emoji: '🥃',
    label: '1× Heißer Jagertee',
    priceHint: '5 €',
    amountEur: 5,
    tagline: 'Mit Extra-Schuss & Schlepplift-Trostpflaster',
    cheersQuip:
      '🥃 Zum Wohl, Jagertee-Retter! Ab sofort klemmt der Schlepplift-Bügel nur noch bei den anderen!',
  },
  {
    id: 'schirmbar',
    emoji: '🍻',
    label: '1× Schirmbar-Runde',
    priceHint: '10 €',
    amountEur: 10,
    tagline: 'Für neue Pisten, Schnee-Effekte & verrückte Frisuren',
    cheersQuip:
      '🍻 Riesen-Runde an der Schirmbar! Die ganze Hütte singt deinen Namen und wirft Konfetti!',
  },
];

export function buildDonateCheckoutUrl(tier: DonateTier): string {
  const handle = DONATE_CONFIG.paypalMeHandle
    .trim()
    .replace(/^https?:\/\/(www\.)?paypal\.(me|com\/paypalme)\//i, '')
    .replace(/^@/, '')
    .replace(/\/+$/, '');

  if (handle) {
    return `https://www.paypal.com/paypalme/${encodeURIComponent(handle)}/${tier.amountEur}EUR`;
  }

  const email = DONATE_CONFIG.paypalEmail.trim();
  if (email && email.includes('@')) {
    const params = new URLSearchParams({
      cmd: '_donations',
      business: email,
      item_name: `Ski or Rye – ${tier.label}`,
      amount: String(tier.amountEur),
      currency_code: 'EUR',
      no_note: '0',
    });
    return `https://www.paypal.com/cgi-bin/webscr?${params.toString()}`;
  }

  const rawUrl = DONATE_CONFIG.url.trim();
  if (!rawUrl) return '';

  const paypalMeMatch = rawUrl.match(/^https?:\/\/(?:www\.)?paypal\.(?:me|com\/paypalme)\/([^/?#]+)/i);
  if (paypalMeMatch?.[1]) {
    return `https://www.paypal.com/paypalme/${paypalMeMatch[1]}/${tier.amountEur}EUR`;
  }

  return rawUrl;
}
