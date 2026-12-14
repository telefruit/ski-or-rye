export type DonateTierId = 'punsch' | 'jagertee' | 'schirmbar';

export interface DonateTier {
  id: DonateTierId;
  emoji: string;
  label: string;
  priceHint: string;
  tagline: string;
  cheersQuip: string;
}

/**
 * Zentrale Konfiguration für den „Spendier uns einen Jagertee!“-Button.
 * Trage hier einfach deinen eigenen Ko-fi-, Buy-Me-a-Coffee-, PayPal.me- oder
 * GitHub-Sponsors-Link ein (z. B. 'https://ko-fi.com/deinname').
 * Bleibt `url` leer, bleibt das Trinkgeld-Fenster komplett offline/virtuell mit
 * lustigem Hütten-Feedback und zeigt diesen Konfigurationshinweis an.
 */
export const DONATE_CONFIG = {
  url: '',
  providerLabel: 'Ko-fi / PayPal',
};

export const DONATE_TIERS: DonateTier[] = [
  {
    id: 'punsch',
    emoji: '☕',
    label: '1× Kinderpunsch',
    priceHint: '3 €',
    tagline: 'Für warme Finger am ESP32-Lötkolben',
    cheersQuip:
      '☕ Prost Kinderpunsch! Der Lötkolben glüht wieder und das Board schnurrt wie ein Kätzchen.',
  },
  {
    id: 'jagertee',
    emoji: '🥃',
    label: '1× Heißer Jagertee',
    priceHint: '5 €',
    tagline: 'Mit Extra-Schuss & Schlepplift-Trostpflaster',
    cheersQuip:
      '🥃 Zum Wohl, Jagertee-Retter! Ab sofort klemmt der Schlepplift-Bügel nur noch bei den anderen!',
  },
  {
    id: 'schirmbar',
    emoji: '🍻',
    label: '1× Schirmbar-Runde',
    priceHint: '10 €',
    tagline: 'Für neue Pisten, Schnee-Effekte & verrückte Frisuren',
    cheersQuip:
      '🍻 Riesen-Runde an der Schirmbar! Die ganze Hütte singt deinen Namen und wirft Konfetti!',
  },
];
