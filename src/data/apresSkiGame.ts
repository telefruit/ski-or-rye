import { formatTemplate, getHairStyleLabel, getPack } from '../i18n';
import type {
  ApresSkiIntensity,
  AvatarId,
  OffPisteReason,
  SkillTier,
  TournamentPlayerStats,
} from '../types/game';

export const APRES_INTENSITY_CONFIG: Record<
  ApresSkiIntensity,
  { liftFallChance: number; extraSips: number }
> = {
  cozy: { liftFallChance: 0.28, extraSips: 0 },
  party: { liftFallChance: 0.45, extraSips: 0 },
  wild: { liftFallChance: 0.72, extraSips: 1 },
};

export function getApresIntensityText(level: ApresSkiIntensity): { label: string; desc: string } {
  return getPack().apresIntensity[level];
}

export function getLiftFallQuips(): string[] {
  return getPack().liftFallQuips;
}

export function getOffPisteQuips(reason: OffPisteReason): string[] {
  const pack = getPack();
  return reason === 'cliff-curve' ? pack.offPisteQuipsCliff : pack.offPisteQuipsDeep;
}

export interface DrinkMeta {
  label: string;
  emoji: string;
  isKids: boolean;
}

export function getDrinkMeta(tier: SkillTier): DrinkMeta {
  const drinks = getPack().drinks;
  if (tier === 'kids') {
    return { label: drinks.kidsLabel, emoji: '☕', isKids: true };
  }
  return { label: drinks.adultLabel, emoji: '🥃', isKids: false };
}

export interface PlayerDrinkVerdict {
  playerId: string;
  name: string;
  avatarId: AvatarId;
  drinkLabel: string;
  drinkEmoji: string;
  isKids: boolean;
  sipsToDrink: number;
  sipsToGive: number;
  reasons: string[];
  liftFalls: number;
  offPisteFalls: number;
  rank: number;
}

export function computeApresSkiVerdicts(
  statsList: TournamentPlayerStats[],
  intensity: ApresSkiIntensity
): PlayerDrinkVerdict[] {
  const sorted = [...statsList].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    return b.totalGatesHit - a.totalGatesHit;
  });

  if (sorted.length === 0) return [];

  const pack = getPack();
  const vText = pack.apresVerdicts;
  const cfg = APRES_INTENSITY_CONFIG[intensity];
  const speedLeader = sorted.reduce(
    (best, cur) => (cur.bestSpeedKmh > best.bestSpeedKmh ? cur : best),
    sorted[0]
  );
  const hasSpeedKing = sorted.length >= 2 && speedLeader.bestSpeedKmh > 0;

  return sorted.map((st, idx) => {
    const rank = idx + 1;
    const drink = getDrinkMeta(st.participant.tier);
    let sipsToDrink = cfg.extraSips;
    let sipsToGive = 0;
    const reasons: string[] = [];

    if (sorted.length === 1) {
      sipsToDrink += 1;
      reasons.push(vText.solo);
    } else if (rank === 1) {
      sipsToGive += 2;
      reasons.push(vText.champion);
    } else if (rank === sorted.length) {
      sipsToDrink += 2;
      reasons.push(vText.lastPlace);
    } else {
      sipsToDrink += 1;
      reasons.push(formatTemplate(vText.midRank, { rank }));
    }

    if (st.liftFalls > 0) {
      sipsToDrink += st.liftFalls;
      reasons.push(formatTemplate(vText.liftFalls, { count: st.liftFalls }));
    }

    if (st.offPisteFalls > 0) {
      sipsToDrink += st.offPisteFalls;
      reasons.push(formatTemplate(vText.offPisteFalls, { count: st.offPisteFalls }));
    }

    if (st.totalCrashes >= 5) {
      sipsToDrink += 2;
      reasons.push(formatTemplate(vText.manyCrashes, { count: st.totalCrashes }));
    } else if (st.totalCrashes >= 2) {
      sipsToDrink += 1;
      reasons.push(formatTemplate(vText.someCrashes, { count: st.totalCrashes }));
    }

    if (st.totalGatesPossible > 0) {
      const ratio = st.totalGatesHit / st.totalGatesPossible;
      if (ratio >= 0.85) {
        sipsToGive += 1;
        reasons.push(formatTemplate(vText.slalomAce, { pct: Math.round(ratio * 100) }));
      } else if (ratio < 0.68 && sorted.length >= 2) {
        sipsToDrink += 1;
        reasons.push(vText.slalomDeco);
      }
    }

    if (hasSpeedKing) {
      if (st.participant.id === speedLeader.participant.id) {
        reasons.push(formatTemplate(vText.speedKing, { kmh: st.bestSpeedKmh }));
      } else {
        sipsToDrink += 1;
        reasons.push(formatTemplate(vText.speedToast, { name: speedLeader.participant.name }));
      }
    }

    if (cfg.extraSips > 0) {
      reasons.push(vText.wildBonus);
    }

    return {
      playerId: st.participant.id,
      name: st.participant.name,
      avatarId: st.participant.avatarId,
      drinkLabel: drink.label,
      drinkEmoji: drink.emoji,
      isKids: drink.isKids,
      sipsToDrink,
      sipsToGive,
      reasons,
      liftFalls: st.liftFalls,
      offPisteFalls: st.offPisteFalls,
      rank,
    };
  });
}

export interface ApresWheelPrompt {
  title: string;
  body: string;
  badge: string;
}

export function buildApresWheelDeck(statsList: TournamentPlayerStats[]): ApresWheelPrompt[] {
  const pack = getPack();
  const sorted = [...statsList].sort((a, b) => b.points - a.points);
  const leader = sorted[0]?.participant;
  const last = sorted[sorted.length - 1]?.participant;
  const mostFalls = [...statsList].sort((a, b) => b.liftFalls - a.liftFalls)[0];
  const mostOffPiste = [...statsList].sort((a, b) => b.offPisteFalls - a.offPisteFalls)[0];
  const mostCrashes = [...statsList].sort((a, b) => b.totalCrashes - a.totalCrashes)[0];
  const speedKing = [...statsList].sort((a, b) => b.bestSpeedKmh - a.bestSpeedKmh)[0];
  const customHairPlayer = statsList.find((s) => s.participant.hairStyle !== 'default');
  const hairLabel = customHairPlayer ? getHairStyleLabel(customHairPlayer.participant.hairStyle) : '';

  return pack.apresWheel.map((tpl, idx) => {
    let body = tpl.bodyFallback;
    if (idx === 1 && leader && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, { leader: leader.name });
    } else if (idx === 2 && mostFalls && mostFalls.liftFalls > 0 && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, {
        fallsName: mostFalls.participant.name,
        fallsCount: mostFalls.liftFalls,
      });
    } else if (idx === 3 && speedKing && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, {
        speedName: speedKing.participant.name,
        speedKmh: speedKing.bestSpeedKmh,
      });
    } else if (idx === 4 && customHairPlayer && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, {
        hairName: customHairPlayer.participant.name,
        hairLabel,
      });
    } else if (idx === 5 && mostCrashes && mostCrashes.totalCrashes > 0 && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, {
        crashName: mostCrashes.participant.name,
        crashCount: mostCrashes.totalCrashes,
      });
    } else if (idx === 6 && last && sorted.length > 1 && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, { lastName: last.name });
    } else if (idx === 12 && mostOffPiste && mostOffPiste.offPisteFalls > 0 && tpl.bodyWithTarget) {
      body = formatTemplate(tpl.bodyWithTarget, {
        offPisteName: mostOffPiste.participant.name,
        offPisteCount: mostOffPiste.offPisteFalls,
      });
    }

    return {
      title: tpl.title,
      badge: tpl.badge,
      body,
    };
  });
}
