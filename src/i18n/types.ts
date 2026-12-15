import type { DonateTierId } from '../data/donateConfig';
import type {
  AiDifficulty,
  ApresSkiIntensity,
  AvatarId,
  HairColorId,
  HairStyleId,
  SkillTier,
  WorldId,
} from '../types/game';

export type LanguageCode = 'de' | 'en' | 'fr' | 'it' | 'nl';

export interface LanguageMeta {
  code: LanguageCode;
  flag: string;
  short: string;
  label: string;
}

export const LANGUAGES: LanguageMeta[] = [
  { code: 'de', flag: '🇩🇪', short: 'DE', label: 'Deutsch' },
  { code: 'en', flag: '🇬🇧', short: 'EN', label: 'English' },
  { code: 'fr', flag: '🇫🇷', short: 'FR', label: 'Français' },
  { code: 'it', flag: '🇮🇹', short: 'IT', label: 'Italiano' },
  { code: 'nl', flag: '🇳🇱', short: 'NL', label: 'Nederlands' },
];

export type UiTextKey =
  | 'util.cameraClose'
  | 'util.cameraStandard'
  | 'util.cameraWide'
  | 'util.cameraTitle'
  | 'util.qualityHigh'
  | 'util.qualityUltra'
  | 'util.qualityTitle'
  | 'util.sound'
  | 'util.soundTitle'
  | 'util.fullscreen'
  | 'util.fullscreenTitle'
  | 'util.boardTitle'
  | 'board.statusDefault'
  | 'board.statusReady'
  | 'board.statusEspConnected'
  | 'board.statusConnecting'
  | 'board.statusUsbError'
  | 'board.selectPort'
  | 'board.noPort'
  | 'board.aborted'
  | 'board.usbErr'
  | 'board.disconnected'
  | 'board.sensorMsg'
  | 'board.lost'
  | 'board.unsupported'
  | 'title.kicker'
  | 'title.subtitle'
  | 'title.start'
  | 'title.profiles'
  | 'title.cal'
  | 'title.controlsHintHtml'
  | 'title.donateBtn'
  | 'profiles.title'
  | 'profiles.newBtn'
  | 'profiles.note'
  | 'profiles.deleteTitle'
  | 'profiles.scoreBadge'
  | 'profiles.statScore'
  | 'profiles.statRaces'
  | 'profiles.statTourneys'
  | 'profiles.defaultSkier'
  | 'profiles.randomLook'
  | 'profiles.nameLabel'
  | 'profiles.namePlaceholder'
  | 'profiles.tierLabel'
  | 'profiles.charLabel'
  | 'profiles.hairLabel'
  | 'profiles.colorLabel'
  | 'profiles.hairColorAria'
  | 'profiles.catAll'
  | 'profiles.catKids'
  | 'profiles.catFamily'
  | 'profiles.catFunny'
  | 'profiles.back'
  | 'profiles.next'
  | 'setup.humanHeading'
  | 'setup.manageBtn'
  | 'setup.humanNote'
  | 'setup.aiHeading'
  | 'setup.aiCount'
  | 'setup.aiSoloOnly'
  | 'setup.aiNote'
  | 'setup.worldHeading'
  | 'setup.worldNote'
  | 'setup.back'
  | 'setup.next'
  | 'mode.summaryPlayers'
  | 'mode.summaryAi'
  | 'mode.summaryWorld'
  | 'mode.trainKicker'
  | 'mode.trainTitle'
  | 'mode.trainNote'
  | 'mode.trainLaunch'
  | 'mode.tourKicker'
  | 'mode.tourTitle'
  | 'mode.tourNote'
  | 'mode.tourLaunch'
  | 'mode.slopeMeta'
  | 'mode.recordBest'
  | 'mode.noRecord'
  | 'mode.fmtWorldCup'
  | 'mode.fmtWorldCupSub'
  | 'mode.fmtGrandTour'
  | 'mode.fmtGrandTourSub'
  | 'mode.stageLabel'
  | 'mode.apresCheckTitle'
  | 'mode.apresCheckNote'
  | 'mode.back'
  | 'lift.tag'
  | 'lift.promptHeading'
  | 'lift.statusHtml'
  | 'lift.holdCountdown'
  | 'lift.holdPausedText'
  | 'lift.btnApres'
  | 'lift.btnGo'
  | 'lift.btnHold'
  | 'lift.btnResumeAuto'
  | 'lift.nextDriver'
  | 'lift.bestHint'
  | 'lift.fallTag'
  | 'lift.fallTitle'
  | 'lift.fallPrompt'
  | 'lift.fallStatus'
  | 'lift.fallBtnGo'
  | 'hud.speedLabel'
  | 'hud.gatesLabel'
  | 'hud.pointsLabel'
  | 'hud.pauseBtn'
  | 'hud.balLeft'
  | 'hud.balRight'
  | 'hud.modeTourney'
  | 'hud.modeTraining'
  | 'hud.go'
  | 'hud.gateHit'
  | 'hud.gateMiss'
  | 'hud.gateCombo'
  | 'hud.jump'
  | 'hud.crashSnowman'
  | 'hud.crashTree'
  | 'hud.crashRock'
  | 'hud.ghostSplit'
  | 'hud.gateBonus'
  | 'hud.pitchTuck'
  | 'hud.pitchBrake'
  | 'hud.pitchCarve'
  | 'hud.edgeDangerLeft'
  | 'hud.edgeDangerRight'
  | 'hud.offPisteLaunchCliff'
  | 'hud.offPisteLaunchDeep'
  | 'hud.missedArenaToast'
  | 'finish.kickerClean'
  | 'finish.kickerFinish'
  | 'finish.playerTitle'
  | 'finish.rawTime'
  | 'finish.gateBonus'
  | 'finish.finalTime'
  | 'finish.maxSpeed'
  | 'finish.summary'
  | 'finish.btnNextDriver'
  | 'finish.btnToResults'
  | 'podium.titleDefault'
  | 'podium.titleFinalTourney'
  | 'podium.titleStage'
  | 'podium.subFinalTourney'
  | 'podium.subStage'
  | 'podium.titleTraining'
  | 'podium.subTraining'
  | 'podium.leftHeading'
  | 'podium.rightTourney'
  | 'podium.rightFamily'
  | 'podium.pts'
  | 'podium.ptsPlus'
  | 'podium.btnApres'
  | 'podium.btnNextStage'
  | 'podium.btnNextSlope'
  | 'podium.btnRematch'
  | 'podium.btnSetup'
  | 'podium.btnProfiles'
  | 'apres.kickerDefault'
  | 'apres.titleDefault'
  | 'apres.mugSingle'
  | 'apres.mugPlural'
  | 'apres.pitstopKicker'
  | 'apres.pitstopTitle'
  | 'apres.pitstopHeading'
  | 'apres.pitstopText'
  | 'apres.pitstopCheersBtn'
  | 'apres.pitstopReturnBtn'
  | 'apres.offPisteKicker'
  | 'apres.offPisteTitle'
  | 'apres.offPisteHeading'
  | 'apres.offPisteTextCliff'
  | 'apres.offPisteTextDeep'
  | 'apres.pitstopOffPisteReturnBtn'
  | 'apres.missedArenaKicker'
  | 'apres.missedArenaTitle'
  | 'apres.missedArenaHeading'
  | 'apres.missedArenaText'
  | 'apres.pitstopMissedArenaReturnBtn'
  | 'apres.partyKicker'
  | 'apres.partyTitle'
  | 'apres.tabTally'
  | 'apres.tabWheel'
  | 'apres.donateBtn'
  | 'apres.donateTitle'
  | 'apres.backPodium'
  | 'apres.newGame'
  | 'apres.groupCheersBtn'
  | 'apres.wheelReadyBadge'
  | 'apres.wheelStartTitle'
  | 'apres.wheelStartBody'
  | 'apres.wheelSpinBtn'
  | 'apres.wheelCheersBtn'
  | 'apres.wheelSpinning'
  | 'offpiste.kicker'
  | 'offpiste.titleCliff'
  | 'offpiste.titleDeep'
  | 'offpiste.btnApres'
  | 'offpiste.btnResume'
  | 'pause.title'
  | 'pause.resume'
  | 'pause.restart'
  | 'pause.nextDriver'
  | 'pause.apres'
  | 'pause.cal'
  | 'pause.setup'
  | 'cal.title'
  | 'cal.statusDefault'
  | 'cal.noteDefault'
  | 'cal.connectBtn'
  | 'cal.disconnectBtn'
  | 'cal.rollLabel'
  | 'cal.pitchLabel'
  | 'cal.steerLabel'
  | 'cal.zeroBtn'
  | 'cal.maxTilt'
  | 'cal.deadzone'
  | 'cal.smoothing'
  | 'cal.invertRoll'
  | 'cal.swapAxes'
  | 'cal.usePitch'
  | 'cal.invertPitch'
  | 'cal.simCheck'
  | 'cal.resetBtn'
  | 'cal.simTilt'
  | 'cal.noteUnsupported'
  | 'cal.noteConnected'
  | 'cal.noteDisconnected'
  | 'donate.title'
  | 'donate.introHtml'
  | 'donate.submitBtn'
  | 'donate.cancelBtn'
  | 'donate.hintExternal'
  | 'donate.hintLocalPrefix'
  | 'donate.hintLocalSuffix'
  | 'donate.feedbackExternal'
  | 'donate.feedbackLocal'
  | 'donate.countSingle'
  | 'donate.countPlural';

export interface TranslationPack {
  docTitle: string;
  docDescription: string;
  ui: Record<UiTextKey, string>;
  worlds: Record<WorldId, { name: string; shortDesc: string; badgeText: string }>;
  slopes: Record<string, { name: string; subtitle: string }>;
  avatars: Record<AvatarId, { label: string; tagline: string }>;
  hairStyles: Record<HairStyleId, string>;
  hairColors: Record<HairColorId, string>;
  skillTiers: Record<SkillTier, { label: string; description: string }>;
  aiRacers: Record<string, { name: string; tagline: string }>;
  aiDifficulty: Record<AiDifficulty, string>;
  apresIntensity: Record<ApresSkiIntensity, { label: string; desc: string }>;
  liftFallQuips: string[];
  offPisteQuipsCliff: string[];
  offPisteQuipsDeep: string[];
  drinks: { kidsLabel: string; adultLabel: string };
  apresVerdicts: {
    solo: string;
    champion: string;
    lastPlace: string;
    midRank: string;
    liftFalls: string;
    offPisteFalls: string;
    manyCrashes: string;
    someCrashes: string;
    slalomAce: string;
    slalomDeco: string;
    speedKing: string;
    speedToast: string;
    wildBonus: string;
    drinkAndGive: string;
    giveSips: string;
    drinkOne: string;
    drinkMany: string;
  };
  apresWheel: Array<{
    title: string;
    badge: string;
    bodyWithTarget?: string;
    bodyFallback: string;
  }>;
  donateTiers: Record<DonateTierId, { label: string; tagline: string; cheersQuip: string }>;
  signs3d: {
    startSuffix: string;
    finishPrefix: string;
    finishSub: string;
    distToFinish: string;
    ghostFallback: string;
  };
}
