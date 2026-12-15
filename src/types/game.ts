export type AvatarId =
  | 'toddler-finn'
  | 'toddler-lotta'
  | 'kid-leo'
  | 'kid-clara'
  | 'kid-emil'
  | 'kid-frida'
  | 'dad-retro'
  | 'mom-alpin'
  | 'grandma-helga'
  | 'grandpa-sepp'
  | 'santa'
  | 'elf-wuschel'
  | 'penguin'
  | 'yeti'
  | 'dino-rexi'
  | 'unicorn-flocke';

export type AvatarCategory = 'kids' | 'family' | 'funny';

export type HairStyleId =
  | 'default'
  | 'pigtails'
  | 'ponytail'
  | 'pippi'
  | 'mohawk'
  | 'afro'
  | 'spacebuns'
  | 'spiky'
  | 'beanie'
  | 'helmet';

export type HairColorId =
  | 'blonde'
  | 'brown'
  | 'black'
  | 'ginger'
  | 'silver'
  | 'pink'
  | 'cyan'
  | 'green'
  | 'blue'
  | 'rainbow';

export interface AvatarAppearance {
  avatarId: AvatarId;
  hairStyle: HairStyleId;
  hairColor: HairColorId;
}

export type HeadwearType =
  | 'pom-beanie'
  | 'braids-earmuffs'
  | 'retro-headband'
  | 'fur-hood'
  | 'alpine-hat'
  | 'santa-hat'
  | 'elf-hat'
  | 'tiara'
  | 'cap'
  | 'cozy-glasses'
  | 'dino-crest'
  | 'unicorn-horn'
  | 'penguin-head'
  | 'yeti-horns';

export type AccessoryType =
  | 'goggles'
  | 'heart-glasses'
  | 'scarf'
  | 'sunglasses'
  | 'round-glasses'
  | 'mustache'
  | 'santa-beard'
  | 'beak'
  | 'yeti-goggles'
  | 'none';

export type OutfitPattern =
  | 'quilted-down'
  | 'polka-snow'
  | 'knit-sweater'
  | 'nordic-sweater'
  | 'retro-chevron'
  | 'onesie-plush';

export type CameraPreset = 'close' | 'standard' | 'wide';
export type GraphicsQuality = 'high' | 'ultra';

export interface AvatarDef {
  id: AvatarId;
  category: AvatarCategory;
  defaultName: string;
  label: string;
  tagline: string;
  emoji: string;
  scale: number;
  headScale: number;
  jacketColor: string;
  accentColor: string;
  pantsColor: string;
  skinColor: string;
  helmetOrHatColor: string;
  skiColor: string;
  bootColor?: string;
  outfitPattern?: OutfitPattern;
  isOnesieSuit?: boolean;
  headwear: HeadwearType;
  accessory: AccessoryType;
  defaultHairStyle: HairStyleId;
  defaultHairColor: HairColorId;
  isToddler?: boolean;
  isAnimalOrFantasy?: boolean;
}

export interface HairStyleDef {
  id: HairStyleId;
  label: string;
  emoji: string;
}

export interface HairColorDef {
  id: HairColorId;
  label: string;
  hex: string;
  swatchCss: string;
}

export type SkillTier = 'kids' | 'normal' | 'pro';

export interface SkillTierConfig {
  id: SkillTier;
  label: string;
  description: string;
  speedMult: number;
  steerResp: number;
  crashPenaltyMult: number;
  gateAssistWidth: number;
}

export interface PlayerStats {
  totalScore: number;
  racesCompleted: number;
  tournamentsWon: number;
  goldMedals: number;
  silverMedals: number;
  bronzeMedals: number;
  bestSlopeTimes: Record<string, number>;
}

export interface PlayerProfile {
  id: string;
  name: string;
  avatarId: AvatarId;
  hairStyle: HairStyleId;
  hairColor: HairColorId;
  tier: SkillTier;
  color: string;
  stats: PlayerStats;
}

export type AiDifficulty = 'easy' | 'medium' | 'pro';

export interface AiRacerDef {
  id: string;
  name: string;
  tagline: string;
  avatarId: AvatarId;
  hairStyle: HairStyleId;
  hairColor: HairColorId;
  difficulty: AiDifficulty;
  color: string;
}

export interface RaceParticipant {
  id: string;
  name: string;
  avatarId: AvatarId;
  hairStyle: HairStyleId;
  hairColor: HairColorId;
  tier: SkillTier;
  color: string;
  isAi: boolean;
  aiDifficulty?: AiDifficulty;
}

export type GameMode = 'training' | 'tournament';
export type TournamentFormat = 'world-cup' | 'grand-tour';

export type WorldId = 'sonnenalm' | 'abendrot' | 'flutlicht' | 'weihnachten';

export interface SlopeDef {
  id: string;
  worldId: WorldId;
  order: 1 | 2 | 3;
  name: string;
  subtitle: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  length: number;
  baseWidth: number;
  grade: number;
  curviness: number;
  gateCount: number;
  treeObstacles: number;
  snowmanCount: number;
  boulderCount: number;
  jumpCount: number;
  iceZoneCount: number;
  baseTopSpeedKmh: number;
  characteristics: string[];
}

export interface WorldAtmosphere {
  skyTop: string;
  skyHorizon: string;
  skyBottom: string;
  fogColor: string;
  fogDensity: number;
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  sunDirection: [number, number, number];
  hemiSkyColor: string;
  hemiGroundColor: string;
  snowHighlight: string;
  snowShadow: string;
  pisteTint: string;
  rockColor: string;
  pineColor: string;
  pineSnowColor: string;
  isNight: boolean;
  hasSunDisc: boolean;
  hasMoonDisc: boolean;
  sunDiscColor: string;
  hasStars: boolean;
  hasAurora: boolean;
  hasFloodlights: boolean;
  hasFairyLights: boolean;
  snowfallIntensity: number;
  snowfallSpeed: number;
}

export interface WorldDef {
  id: WorldId;
  name: string;
  shortDesc: string;
  badgeText: string;
  accentHex: string;
  atmosphere: WorldAtmosphere;
  slopes: [SlopeDef, SlopeDef, SlopeDef];
}

export interface GhostFrame {
  time: number;
  dist: number;
  lateralX: number;
  lean: number;
  crouch: number;
  airY: number;
}

export type OffPisteReason = 'cliff-curve' | 'deep-snow';

export interface RunResult {
  playerId: string;
  participantName: string;
  isAi: boolean;
  slopeId: string;
  rawTime: number;
  gateBonusSec: number;
  finalTime: number;
  gatesHit: number;
  gatesMissed: number;
  gatesTotal: number;
  gatePoints: number;
  maxSpeedKmh: number;
  crashes: number;
  offPisteFalls: number;
  missedArena?: boolean;
  pointsEarned: number;
  ghostFrames: GhostFrame[];
}

export interface BoardCalibration {
  zeroRoll: number;
  zeroPitch: number;
  maxRollDeg: number;
  maxPitchDeg: number;
  deadzoneDeg: number;
  smoothing: number;
  invertRoll: boolean;
  invertPitch: boolean;
  swapAxes: boolean;
  usePitch: boolean;
}

export type SerialStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface InputSnapshot {
  steer: number;
  carveDrive?: number;
  pitch: number;
  rawRollDeg: number;
  rawPitchDeg: number;
  filteredRollDeg: number;
  filteredPitchDeg: number;
  buttonPressed: boolean;
  source: 'esp32' | 'keyboard' | 'sim';
}

export type ApresSkiIntensity = 'cozy' | 'party' | 'wild';

export interface TournamentPlayerStats {
  participant: RaceParticipant;
  points: number;
  totalGatesHit: number;
  totalGatesPossible: number;
  totalCrashes: number;
  bestSpeedKmh: number;
  liftFalls: number;
  offPisteFalls: number;
  drinksTaken: number;
}

export type ScreenState =
  | 'title'
  | 'profiles'
  | 'match-setup'
  | 'mode-select'
  | 'lift'
  | 'countdown'
  | 'racing'
  | 'finish'
  | 'podium'
  | 'apres-ski';

export interface HudLiveStats {
  elapsedSec: number;
  speedKmh: number;
  progress: number;
  gatesHit: number;
  gatesMissed: number;
  gatesTotal: number;
  gatePoints: number;
  gateBonusSec: number;
  ghostDeltaSec: number | null;
  comboCount: number;
  crashes: number;
  inAir: boolean;
  edgeDanger: -1 | 0 | 1;
}
