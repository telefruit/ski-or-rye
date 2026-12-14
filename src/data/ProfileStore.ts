import { AVATAR_MAP, PLAYER_COLORS } from '../data/avatars';
import type { AvatarId, HairColorId, HairStyleId, PlayerProfile, PlayerStats, SkillTier } from '../types/game';

const PROFILES_STORAGE_KEY = 'ski_or_rye_profiles_v2';
const LEGACY_PROFILES_STORAGE_KEY = 'gipfelgaudi_profiles_v2';

function emptyStats(): PlayerStats {
  return {
    totalScore: 0,
    racesCompleted: 0,
    tournamentsWon: 0,
    goldMedals: 0,
    silverMedals: 0,
    bronzeMedals: 0,
    bestSlopeTimes: {},
  };
}

function createInitialProfiles(): PlayerProfile[] {
  return [
    {
      id: 'prof-lotta',
      name: 'Lotta',
      avatarId: 'toddler-lotta',
      hairStyle: 'pigtails',
      hairColor: 'brown',
      tier: 'kids',
      color: PLAYER_COLORS[0],
      stats: emptyStats(),
    },
    {
      id: 'prof-leo',
      name: 'Leo',
      avatarId: 'kid-leo',
      hairStyle: 'helmet',
      hairColor: 'blonde',
      tier: 'normal',
      color: PLAYER_COLORS[1],
      stats: emptyStats(),
    },
    {
      id: 'prof-bernd',
      name: 'Papa Bernd',
      avatarId: 'dad-retro',
      hairStyle: 'default',
      hairColor: 'brown',
      tier: 'normal',
      color: PLAYER_COLORS[2],
      stats: emptyStats(),
    },
  ];
}

export class ProfileStore {
  private profiles: PlayerProfile[];

  constructor() {
    this.profiles = this.load();
  }

  private load(): PlayerProfile[] {
    try {
      const raw =
        localStorage.getItem(PROFILES_STORAGE_KEY) ??
        localStorage.getItem(LEGACY_PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PlayerProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((p, idx) => ({
            ...p,
            avatarId: AVATAR_MAP[p.avatarId] ? p.avatarId : 'kid-leo',
            hairStyle: p.hairStyle || 'default',
            hairColor: p.hairColor || 'blonde',
            tier: p.tier || 'normal',
            color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
            stats: {
              ...emptyStats(),
              ...(p.stats || {}),
              bestSlopeTimes: p.stats?.bestSlopeTimes ?? {},
            },
          }));
        }
      }
    } catch {
      // fallback to initial defaults
    }
    const initial = createInitialProfiles();
    this.saveList(initial);
    return initial;
  }

  private saveList(list: PlayerProfile[]): void {
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore storage quota errors
    }
  }

  public getProfiles(): PlayerProfile[] {
    return this.profiles;
  }

  public getById(id: string): PlayerProfile | undefined {
    return this.profiles.find((p) => p.id === id);
  }

  public createProfile(
    name: string,
    avatarId: AvatarId,
    hairStyle: HairStyleId,
    hairColor: HairColorId,
    tier: SkillTier
  ): PlayerProfile {
    const idx = this.profiles.length;
    const profile: PlayerProfile = {
      id: `prof-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: name.trim() || AVATAR_MAP[avatarId]?.defaultName || 'Skifahrer',
      avatarId,
      hairStyle,
      hairColor,
      tier,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      stats: emptyStats(),
    };
    this.profiles.push(profile);
    this.saveList(this.profiles);
    return profile;
  }

  public updateProfile(id: string, patch: Partial<Omit<PlayerProfile, 'id' | 'stats'>>): PlayerProfile | undefined {
    const p = this.getById(id);
    if (!p) return undefined;
    Object.assign(p, patch);
    this.saveList(this.profiles);
    return p;
  }

  public deleteProfile(id: string): boolean {
    if (this.profiles.length <= 1) return false;
    const next = this.profiles.filter((p) => p.id !== id);
    if (next.length === this.profiles.length) return false;
    this.profiles = next;
    this.saveList(this.profiles);
    return true;
  }

  public recordRaceScore(
    profileId: string,
    slopeId: string,
    finalTime: number,
    pointsEarned: number,
    rank: number
  ): void {
    const p = this.getById(profileId);
    if (!p) return;
    p.stats.totalScore += Math.max(0, Math.round(pointsEarned));
    p.stats.racesCompleted += 1;
    if (rank === 1) p.stats.goldMedals += 1;
    else if (rank === 2) p.stats.silverMedals += 1;
    else if (rank === 3) p.stats.bronzeMedals += 1;

    const prevBest = p.stats.bestSlopeTimes[slopeId];
    if (!prevBest || finalTime < prevBest) {
      p.stats.bestSlopeTimes[slopeId] = Number(finalTime.toFixed(2));
    }
    this.saveList(this.profiles);
  }

  public recordTournamentWin(profileId: string): void {
    const p = this.getById(profileId);
    if (!p) return;
    p.stats.tournamentsWon += 1;
    this.saveList(this.profiles);
  }

  public getOverallBestForSlope(slopeId: string): { time: number; playerName: string } | null {
    let best: { time: number; playerName: string } | null = null;
    for (const p of this.profiles) {
      const t = p.stats.bestSlopeTimes[slopeId];
      if (typeof t === 'number' && (!best || t < best.time)) {
        best = { time: t, playerName: p.name };
      }
    }
    return best;
  }
}
