import type { DonateTierId } from '../data/donateConfig';
import type {
  AiDifficulty,
  AvatarId,
  HairColorId,
  HairStyleId,
  SkillTier,
  WorldId,
} from '../types/game';
import { PACK_DE } from './de';
import { PACK_EN } from './en';
import { PACK_FR } from './fr';
import { PACK_IT } from './it';
import { PACK_NL } from './nl';
import { LANGUAGES, type LanguageCode, type TranslationPack, type UiTextKey } from './types';

export { LANGUAGES, type LanguageCode, type TranslationPack, type UiTextKey };

const LANG_STORAGE_KEY = 'ski_or_rye_lang_v1';

const PACKS: Record<LanguageCode, TranslationPack> = {
  de: PACK_DE,
  en: PACK_EN,
  fr: PACK_FR,
  it: PACK_IT,
  nl: PACK_NL,
};

function isValidLang(val: string | null | undefined): val is LanguageCode {
  return val === 'de' || val === 'en' || val === 'fr' || val === 'it' || val === 'nl';
}

function detectInitialLang(): LanguageCode {
  if (typeof window !== 'undefined') {
    const queryLang = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (isValidLang(queryLang)) return queryLang;

    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (isValidLang(saved)) return saved;
    } catch {
      // ignore storage restrictions
    }

    const nav = navigator.language?.slice(0, 2).toLowerCase();
    if (isValidLang(nav)) return nav;
  }
  return 'de';
}

let currentLang: LanguageCode = detectInitialLang();
const listeners = new Set<(lang: LanguageCode) => void>();

export function getLang(): LanguageCode {
  return currentLang;
}

export function getPack(lang: LanguageCode = currentLang): TranslationPack {
  return PACKS[lang] ?? PACK_DE;
}

export function formatTemplate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}

export function t(key: UiTextKey, params?: Record<string, string | number>): string {
  const pack = getPack();
  const raw = pack.ui[key] ?? PACK_DE.ui[key] ?? key;
  return formatTemplate(raw, params);
}

export function setLang(next: LanguageCode): void {
  if (!isValidLang(next)) return;
  currentLang = next;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }

  if (typeof document !== 'undefined') {
    const pack = getPack(next);
    document.documentElement.lang = next;
    document.title = pack.docTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', pack.docDescription);
    }
  }

  for (const fn of listeners) {
    fn(next);
  }
}

export function onLangChange(fn: (lang: LanguageCode) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyDomTranslations(root: ParentNode = document): void {
  const pack = getPack();
  if (typeof document !== 'undefined' && root === document) {
    document.documentElement.lang = currentLang;
    document.title = pack.docTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', pack.docDescription);
    }
  }

  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as UiTextKey | undefined;
    if (key) el.textContent = t(key);
  });

  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
    const key = el.dataset.i18nHtml as UiTextKey | undefined;
    if (key) el.innerHTML = t(key);
  });

  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder as UiTextKey | undefined;
    if (key) el.placeholder = t(key);
  });

  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle as UiTextKey | undefined;
    if (key) el.title = t(key);
  });
}

export function getWorldText(id: WorldId) {
  return getPack().worlds[id] ?? PACK_DE.worlds[id];
}

export function getSlopeText(id: string) {
  return getPack().slopes[id] ?? PACK_DE.slopes[id] ?? { name: id, subtitle: '' };
}

export function getAvatarText(id: AvatarId) {
  return getPack().avatars[id] ?? PACK_DE.avatars[id];
}

export function getHairStyleLabel(id: HairStyleId): string {
  return getPack().hairStyles[id] ?? PACK_DE.hairStyles[id];
}

export function getHairColorLabel(id: HairColorId): string {
  return getPack().hairColors[id] ?? PACK_DE.hairColors[id];
}

export function getSkillTierText(tier: SkillTier) {
  return getPack().skillTiers[tier] ?? PACK_DE.skillTiers[tier];
}

export function getAiRacerText(id: string) {
  return getPack().aiRacers[id] ?? PACK_DE.aiRacers[id] ?? { name: id, tagline: '' };
}

export function getAiDiffLabel(diff: AiDifficulty): string {
  return getPack().aiDifficulty[diff] ?? PACK_DE.aiDifficulty[diff];
}

export function getDonateTierText(id: DonateTierId) {
  return getPack().donateTiers[id] ?? PACK_DE.donateTiers[id];
}
