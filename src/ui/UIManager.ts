import {
  APRES_INTENSITY_CONFIG,
  buildApresWheelDeck,
  computeApresSkiVerdicts,
  getApresIntensityText,
  getDrinkMeta,
  getLiftFallQuips,
  getOffPisteQuips,
  type ApresWheelPrompt,
} from '../data/apresSkiGame';
import { AI_RACERS } from '../data/aiRacers';
import { AVATARS, AVATAR_MAP, HAIR_COLORS, HAIR_STYLES, PLAYER_COLORS } from '../data/avatars';
import {
  DONATE_CONFIG,
  DONATE_TIERS,
  buildDonateCheckoutUrl,
  type DonateTierId,
} from '../data/donateConfig';
import { ProfileStore } from '../data/ProfileStore';
import { WORLDS, WORLD_MAP, getNextSlope } from '../data/worlds';
import {
  applyDomTranslations,
  formatTemplate,
  getAiDiffLabel,
  getAiRacerText,
  getAvatarText,
  getDonateTierText,
  getHairColorLabel,
  getHairStyleLabel,
  getLang,
  getPack,
  getSkillTierText,
  getSlopeText,
  getWorldText,
  onLangChange,
  setLang,
  t,
  type LanguageCode,
} from '../i18n';
import type { SoundEngine } from '../audio/SoundEngine';
import type { BoardController } from '../input/BoardController';
import { simulateAiRun, type AiPrecomputedRun, type EngineEvent, type SkiEngine } from '../scene/SkiEngine';
import { TerrainMath } from '../scene/TerrainMath';
import type {
  ApresSkiIntensity,
  AvatarCategory,
  AvatarId,
  GameMode,
  HairColorId,
  HairStyleId,
  HudLiveStats,
  OffPisteReason,
  RaceParticipant,
  RunResult,
  ScreenState,
  SkillTier,
  SlopeDef,
  TournamentFormat,
  TournamentPlayerStats,
  WorldDef,
  WorldId,
} from '../types/game';
import { AvatarPreview } from './AvatarPreview';

function formatTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const secs = Math.floor(rem);
  const hundredths = Math.floor((rem - secs) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

interface StageItem {
  world: WorldDef;
  slope: SlopeDef;
}

export class UIManager {
  private engine: SkiEngine;
  private board: BoardController;
  private sound: SoundEngine;
  private profileStore = new ProfileStore();
  private avatarPreview: AvatarPreview;

  private screen: ScreenState = 'title';
  private editingProfileId = '';
  private avatarCategoryFilter: 'all' | AvatarCategory = 'all';

  // Match Setup State
  private selectedHumanIds = new Set<string>();
  private selectedAiIds = new Set<string>();
  private selectedWorldId: WorldId = 'sonnenalm';
  private selectedTrainingSlopeId: string = WORLDS[0].slopes[0].id;
  private tournamentFormat: TournamentFormat = 'world-cup';
  private apresSkiEnabled = true;
  private apresIntensity: ApresSkiIntensity = 'party';

  // Active Match / Tournament Runtime
  private activeGameMode: GameMode = 'training';
  private stageQueue: StageItem[] = [];
  private currentStageIdx = 0;
  private humanParticipants: RaceParticipant[] = [];
  private aiParticipants: RaceParticipant[] = [];
  private activeHumanIdx = 0;
  private stageAiRuns: AiPrecomputedRun[] = [];
  private stageHumanResults: RunResult[] = [];
  private tournamentTotals: Record<string, { participant: RaceParticipant; points: number }> = {};
  private tournamentStats: Record<string, TournamentPlayerStats> = {};
  private consecutiveSafeLifts = 0;
  private liftHasFallen = false;
  private lastLiftQuipIdx = 0;

  // Cached Finish / Podium state for live language switching
  private lastFinishResult: RunResult | null = null;
  private lastFinishParticipant: RaceParticipant | null = null;
  private lastPodiumAllStageRuns: RunResult[] = [];
  private lastPodiumTourneyStandings: Array<{ participant: RaceParticipant; points: number }> = [];
  private lastPodiumIsFinal = false;

  // Après-Ski State
  private apresMode: 'party' | 'pitstop' = 'party';
  private apresPitstopReason: 'lift-fall' | 'off-piste' | 'missed-arena' = 'lift-fall';
  private missedArenaTimeout = 0;
  private lastOffPisteInfo: { reason: OffPisteReason; speedKmh: number; quipIdx: number } | null = null;
  private offPisteOverlayVisible = false;
  private apresMugsToasted = 0;
  private apresActiveTab: 'tally' | 'wheel' = 'tally';
  private apresWheelDeck: ApresWheelPrompt[] = [];
  private apresWheelIdx = 0;
  private apresWheelRevealed = false;
  private apresWheelSpinning = false;
  private apresPitstopHuman: RaceParticipant | null = null;
  private apresStatsSnapshot: TournamentPlayerStats[] = [];

  private paused = false;
  private liftHoldPaused = false;
  private calOpen = false;
  private donateOpen = false;
  private selectedDonateTierId: DonateTierId = 'jagertee';
  private virtualJagerteesBought = 0;
  private donateFeedbackExternal = false;
  private toastTimeout = 0;
  private uiRaf = 0;
  private lastUiMs = 0;

  private el = {
    screens: {
      title: document.getElementById('screen-title')!,
      profiles: document.getElementById('screen-profiles')!,
      'match-setup': document.getElementById('screen-match-setup')!,
      'mode-select': document.getElementById('screen-mode-select')!,
      lift: document.getElementById('screen-lift')!,
      hud: document.getElementById('screen-hud')!,
      finish: document.getElementById('screen-finish')!,
      podium: document.getElementById('screen-podium')!,
      'apres-ski': document.getElementById('screen-apres-ski')!,
    },
    langButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('#lang-switcher .lang-btn')),
    boardDot: document.getElementById('board-status-dot')!,
    boardLabel: document.getElementById('board-status-label')!,
    soundIcon: document.getElementById('sound-icon')!,

    // Profiles Studio
    profileRosterList: document.getElementById('profile-roster-list')!,
    btnCreateProfile: document.getElementById('btn-create-profile') as HTMLButtonElement,
    inputProfileName: document.getElementById('input-profile-name') as HTMLInputElement,
    tierSelector: document.getElementById('tier-selector')!,
    profileStatsBar: document.getElementById('profile-stats-bar')!,
    avatarCatTabs: document.getElementById('avatar-cat-tabs')!,
    avatarGrid: document.getElementById('avatar-grid')!,
    hairStyleGrid: document.getElementById('hair-style-grid')!,
    hairColorGrid: document.getElementById('hair-color-grid')!,
    avatarCaption: document.getElementById('avatar-preview-caption')!,

    // Match Setup (Step 1)
    setupHumanList: document.getElementById('setup-human-list')!,
    setupAiList: document.getElementById('setup-ai-list')!,
    setupAiCount: document.getElementById('setup-ai-count')!,
    setupWorldList: document.getElementById('setup-world-list')!,
    btnSetupNext: document.getElementById('btn-setup-next') as HTMLButtonElement,

    // Mode Select (Step 2)
    modeSummaryBar: document.getElementById('mode-summary-bar')!,
    trainingSlopeList: document.getElementById('training-slope-list')!,
    tournamentFormatTabs: document.getElementById('tournament-format-tabs')!,
    tournamentStagesPreview: document.getElementById('tournament-stages-preview')!,
    chkApresSki: document.getElementById('chk-apres-ski') as HTMLInputElement,
    apresIntensityBar: document.getElementById('apres-intensity-bar')!,

    // Lift
    liftTopBanner: document.getElementById('lift-top-banner')!,
    liftTag: document.getElementById('lift-tag')!,
    liftNextTitle: document.getElementById('lift-next-title')!,
    liftBestHint: document.getElementById('lift-best-hint')!,
    liftPromptHeading: document.getElementById('lift-prompt-heading')!,
    liftStatusText: document.getElementById('lift-status-text')!,
    liftTiltMarker: document.getElementById('lift-tilt-marker')!,
    liftAutoFill: document.getElementById('lift-autostart-fill')!,
    btnLiftToApres: document.getElementById('btn-lift-to-apres') as HTMLButtonElement,
    btnLiftGo: document.getElementById('btn-lift-go') as HTMLButtonElement,
    btnLiftHold: document.getElementById('btn-lift-hold')!,

    // HUD
    hudEmoji: document.getElementById('hud-avatar-emoji')!,
    hudPlayerName: document.getElementById('hud-player-name')!,
    hudSlopeName: document.getElementById('hud-slope-name')!,
    hudModeBadge: document.getElementById('hud-mode-badge')!,
    hudTimer: document.getElementById('hud-timer')!,
    hudSplit: document.getElementById('hud-ghost-split')!,
    hudSpeed: document.getElementById('hud-speed')!,
    hudGates: document.getElementById('hud-gates')!,
    hudPoints: document.getElementById('hud-points')!,
    hudProgressFill: document.getElementById('hud-progress-fill')!,
    hudToast: document.getElementById('hud-toast')!,
    countdownBanner: document.getElementById('countdown-banner')!,
    hudEdgeWarning: document.getElementById('hud-edge-warning')!,
    hudOffPisteCard: document.getElementById('hud-offpiste-card')!,
    offPisteKicker: document.getElementById('offpiste-kicker')!,
    offPisteTitle: document.getElementById('offpiste-title')!,
    offPisteQuip: document.getElementById('offpiste-quip')!,
    btnOffPisteApres: document.getElementById('btn-offpiste-apres') as HTMLButtonElement,
    btnOffPisteResume: document.getElementById('btn-offpiste-resume') as HTMLButtonElement,
    hudTiltMarker: document.getElementById('hud-tilt-marker')!,
    hudPitchBadge: document.getElementById('hud-pitch-badge')!,

    // Finish
    finishKicker: document.getElementById('finish-kicker')!,
    finishPlayerTitle: document.getElementById('finish-player-title')!,
    finishRawTime: document.getElementById('finish-raw-time')!,
    finishGateBonus: document.getElementById('finish-gate-bonus')!,
    finishFinalTime: document.getElementById('finish-final-time')!,
    finishMaxSpeed: document.getElementById('finish-max-speed')!,
    finishGatesSummary: document.getElementById('finish-gates-summary')!,
    btnFinishNext: document.getElementById('btn-finish-next')!,

    // Podium
    podiumTitle: document.getElementById('podium-title')!,
    podiumSubtitle: document.getElementById('podium-subtitle')!,
    podiumStages: document.getElementById('podium-stages')!,
    podiumLeftHeading: document.getElementById('podium-left-heading')!,
    podiumRightHeading: document.getElementById('podium-right-heading')!,
    podiumRunTable: document.getElementById('podium-run-table')!,
    podiumCupTable: document.getElementById('podium-cup-table')!,
    btnPodiumApres: document.getElementById('btn-podium-apres') as HTMLButtonElement,
    btnPodiumPrimary: document.getElementById('btn-podium-primary') as HTMLButtonElement,

    // Après-Ski Screen
    apresKicker: document.getElementById('apres-kicker')!,
    apresTitle: document.getElementById('apres-title')!,
    apresMugCounter: document.getElementById('apres-mug-counter')!,
    apresPitstopPanel: document.getElementById('apres-pitstop-panel')!,
    apresPitstopHeading: document.getElementById('apres-pitstop-heading')!,
    apresPitstopText: document.getElementById('apres-pitstop-text')!,
    btnPitstopReturn: document.getElementById('btn-pitstop-return') as HTMLButtonElement,
    apresPartyPanel: document.getElementById('apres-party-panel')!,
    tabApresTally: document.getElementById('tab-apres-tally')!,
    tabApresWheel: document.getElementById('tab-apres-wheel')!,
    apresTallyView: document.getElementById('apres-tally-view')!,
    apresWheelView: document.getElementById('apres-wheel-view')!,
    apresVerdictsGrid: document.getElementById('apres-verdicts-grid')!,
    apresWheelBadge: document.getElementById('apres-wheel-badge')!,
    apresWheelTitle: document.getElementById('apres-wheel-title')!,
    apresWheelBody: document.getElementById('apres-wheel-body')!,
    btnApresSpin: document.getElementById('btn-apres-spin') as HTMLButtonElement,

    // Modals
    modalPause: document.getElementById('modal-pause')!,
    btnPauseApres: document.getElementById('btn-pause-apres') as HTMLButtonElement,
    modalCal: document.getElementById('modal-calibration')!,
    calStatus: document.getElementById('cal-serial-status')!,
    calNote: document.getElementById('cal-serial-note')!,
    btnEspConnect: document.getElementById('btn-esp-connect') as HTMLButtonElement,
    btnEspDisconnect: document.getElementById('btn-esp-disconnect') as HTMLButtonElement,
    calPlank: document.getElementById('cal-board-plank')!,
    calRollReadout: document.getElementById('cal-roll-readout')!,
    calPitchReadout: document.getElementById('cal-pitch-readout')!,
    calSteerReadout: document.getElementById('cal-steer-readout')!,
    rangeMaxDeg: document.getElementById('range-max-deg') as HTMLInputElement,
    valMaxDeg: document.getElementById('val-max-deg')!,
    rangeDeadzone: document.getElementById('range-deadzone') as HTMLInputElement,
    valDeadzone: document.getElementById('val-deadzone')!,
    rangeSmoothing: document.getElementById('range-smoothing') as HTMLInputElement,
    valSmoothing: document.getElementById('val-smoothing')!,
    chkInvertRoll: document.getElementById('chk-invert-roll') as HTMLInputElement,
    chkSwapAxes: document.getElementById('chk-swap-axes') as HTMLInputElement,
    chkUsePitch: document.getElementById('chk-use-pitch') as HTMLInputElement,
    chkInvertPitch: document.getElementById('chk-invert-pitch') as HTMLInputElement,
    chkSimActive: document.getElementById('chk-sim-active') as HTMLInputElement,
    rangeSimRoll: document.getElementById('range-sim-roll') as HTMLInputElement,
    valSimRoll: document.getElementById('val-sim-roll')!,

    // Donate Modal
    modalDonate: document.getElementById('modal-donate')!,
    donateTiersGrid: document.getElementById('donate-tiers-grid')!,
    donateFeedback: document.getElementById('donate-feedback')!,
    btnDonateSubmit: document.getElementById('btn-donate-submit') as HTMLButtonElement,
    donateConfigHint: document.getElementById('donate-config-hint')!,
  };

  constructor(engine: SkiEngine, board: BoardController, sound: SoundEngine) {
    this.engine = engine;
    this.board = board;
    this.sound = sound;

    const previewCanvas = document.getElementById('avatar-preview-canvas') as HTMLCanvasElement;
    this.avatarPreview = new AvatarPreview(previewCanvas);

    // Initiale Auswahl vorbelegen
    const allProfiles = this.profileStore.getProfiles();
    this.editingProfileId = allProfiles[0]?.id ?? '';
    allProfiles.slice(0, 1).forEach((p) => this.selectedHumanIds.add(p.id));

    this.bindEvents();
    this.applyLanguageUI();
    onLangChange(() => this.applyLanguageUI());
    this.syncCalibrationModalInputs();
    this.board.onStatusChange(() => this.syncBoardStatusUI());

    // Initiale 3D-Szene laden
    const world = WORLD_MAP[this.selectedWorldId] ?? WORLDS[0];
    this.engine.setArenaSpectators(this.buildArenaSpectators());
    this.engine.loadWorldAndSlope(world, world.slopes[0]);
    this.showScreen('title');

    this.lastUiMs = performance.now();
    this.uiRaf = requestAnimationFrame(this.uiLoop);
  }

  private applyLanguageUI(): void {
    const activeLang = getLang();
    applyDomTranslations(document);

    this.el.langButtons.forEach((btn) => {
      const code = btn.dataset.lang as LanguageCode | undefined;
      btn.classList.toggle('active', code === activeLang);
    });

    this.syncBoardStatusUI();
    this.syncCameraAndQualityUI();

    if (this.donateOpen) {
      this.renderDonateModal();
      if (!this.el.donateFeedback.hidden) {
        this.renderDonateFeedback(this.donateFeedbackExternal);
      }
    }

    if (this.screen === 'profiles') {
      this.renderProfilesScreen();
    } else if (this.screen === 'match-setup') {
      this.renderMatchSetupScreen();
    } else if (this.screen === 'mode-select') {
      this.renderModeSelectScreen();
    } else if (this.screen === 'lift') {
      this.renderLiftTexts();
    } else if (this.screen === 'racing' || this.screen === 'countdown') {
      const stage = this.stageQueue[this.currentStageIdx];
      if (stage) {
        this.el.hudSlopeName.textContent = `${getWorldText(stage.world.id).name} · ${getSlopeText(stage.slope.id).name}`;
        this.el.hudModeBadge.textContent =
          this.activeGameMode === 'tournament'
            ? t('hud.modeTourney', { cur: this.currentStageIdx + 1, total: this.stageQueue.length })
            : t('hud.modeTraining');
      }
      if (this.offPisteOverlayVisible) {
        this.renderOffPisteCard();
      }
    } else if (this.screen === 'finish') {
      this.renderFinishScreen();
    } else if (this.screen === 'podium') {
      this.renderPodiumScreen();
    } else if (this.screen === 'apres-ski') {
      this.el.apresMugCounter.textContent = this.formatMugCounter();
      if (this.apresMode === 'pitstop') {
        this.renderApresPitstopTexts();
      } else {
        this.apresWheelDeck = buildApresWheelDeck(this.apresStatsSnapshot);
        this.el.apresKicker.textContent = t('apres.partyKicker');
        this.el.apresTitle.textContent = t('apres.partyTitle');
        this.renderApresVerdicts(this.apresStatsSnapshot);
        if (!this.apresWheelSpinning && this.apresWheelRevealed) {
          const cur = this.apresWheelDeck[this.apresWheelIdx];
          if (cur) {
            this.el.apresWheelBadge.textContent = cur.badge;
            this.el.apresWheelTitle.textContent = cur.title;
            this.el.apresWheelBody.textContent = cur.body;
          }
        }
      }
    }
  }

  private bindEvents(): void {
    const unlockAudio = () => {
      if (!this.sound.isRunning()) {
        this.sound.unlock();
      }
    };
    window.addEventListener('click', unlockAudio);
    window.addEventListener('pointerup', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    window.addEventListener('touchstart', unlockAudio, { passive: true });

    // Language Switcher
    this.el.langButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.lang as LanguageCode | undefined;
        if (!code || code === getLang()) return;
        this.sound.playClick();
        setLang(code);
      });
    });

    // Top Utility Bar
    document.getElementById('btn-board-status')!.addEventListener('click', () => {
      this.sound.playClick();
      this.openCalibration();
    });
    document.getElementById('btn-camera-mode')!.addEventListener('click', () => {
      this.sound.playClick();
      this.engine.cycleCameraPreset();
      this.syncCameraAndQualityUI();
      if (this.screen === 'racing' || this.screen === 'countdown') {
        this.showHudToast(`📷 ${this.getCameraPresetLabel()}`);
      }
    });
    document.getElementById('btn-quality-mode')!.addEventListener('click', () => {
      this.sound.playClick();
      this.engine.toggleQuality();
      this.syncCameraAndQualityUI();
      if (this.screen === 'racing' || this.screen === 'countdown') {
        this.showHudToast(`✨ ${this.getQualityLabel()}`);
      }
    });
    document.getElementById('btn-sound-toggle')!.addEventListener('click', () => {
      this.sound.unlock();
      const muted = this.sound.toggleMute();
      this.el.soundIcon.textContent = muted ? '🔇' : '🔊';
    });
    document.getElementById('btn-fullscreen')!.addEventListener('click', () => {
      this.sound.playClick();
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else {
        void document.exitFullscreen().catch(() => {});
      }
    });

    // 1) Title
    document.getElementById('btn-start-game')!.addEventListener('click', () => {
      this.sound.playClick();
      this.ensureAtLeastOneSelectedHuman();
      this.showScreen('match-setup');
    });
    document.getElementById('btn-manage-profiles')!.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('profiles');
    });
    document.getElementById('btn-open-cal-title')!.addEventListener('click', () => {
      this.sound.playClick();
      this.openCalibration();
    });
    document.getElementById('btn-donate-title')!.addEventListener('click', () => {
      this.sound.playClick();
      this.openDonateModal();
    });

    // 2) Profiles Studio
    this.el.btnCreateProfile.addEventListener('click', () => {
      this.sound.playClick();
      const idx = this.profileStore.getProfiles().length;
      const preset = AVATARS[idx % AVATARS.length];
      const created = this.profileStore.createProfile(
        preset.defaultName,
        preset.id,
        preset.defaultHairStyle,
        preset.defaultHairColor,
        preset.category === 'kids' ? 'kids' : 'normal'
      );
      this.editingProfileId = created.id;
      this.selectedHumanIds.add(created.id);
      this.renderProfilesScreen();
      this.el.inputProfileName.focus();
      this.el.inputProfileName.select();
    });

    document.getElementById('btn-random-look')!.addEventListener('click', () => {
      const prof = this.profileStore.getById(this.editingProfileId);
      if (!prof) return;
      this.sound.playClick();
      const av = AVATARS[Math.floor(Math.random() * AVATARS.length)];
      const hs = HAIR_STYLES[Math.floor(Math.random() * HAIR_STYLES.length)];
      const hc = HAIR_COLORS[Math.floor(Math.random() * HAIR_COLORS.length)];
      this.profileStore.updateProfile(prof.id, {
        avatarId: av.id,
        hairStyle: hs.id,
        hairColor: hc.id,
      });
      this.renderProfilesScreen();
    });

    this.el.inputProfileName.addEventListener('input', () => {
      const prof = this.profileStore.getById(this.editingProfileId);
      if (!prof) return;
      this.profileStore.updateProfile(prof.id, { name: this.el.inputProfileName.value || t('profiles.defaultSkier') });
      this.renderProfileRosterOnly();
    });

    document.getElementById('btn-profiles-back')!.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('title');
    });
    document.getElementById('btn-profiles-start-game')!.addEventListener('click', () => {
      this.sound.playClick();
      this.ensureAtLeastOneSelectedHuman();
      this.showScreen('match-setup');
    });

    // 3) Match Setup (Step 1)
    document.getElementById('btn-setup-edit-profiles')!.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('profiles');
    });
    document.getElementById('btn-setup-back')!.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('title');
    });
    this.el.btnSetupNext.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('mode-select');
    });

    // 4) Mode Select (Step 2)
    document.getElementById('btn-mode-back')!.addEventListener('click', () => {
      this.sound.playClick();
      this.showScreen('match-setup');
    });
    this.el.chkApresSki.addEventListener('change', () => {
      this.sound.playClick();
      this.apresSkiEnabled = this.el.chkApresSki.checked;
      this.renderModeSelectScreen();
    });
    document.getElementById('btn-launch-training')!.addEventListener('click', () => {
      this.sound.playClick();
      this.launchMatch('training');
    });
    document.getElementById('btn-launch-tournament')!.addEventListener('click', () => {
      this.sound.playClick();
      this.launchMatch('tournament');
    });

    // 5) Lift Controls
    this.el.btnLiftToApres.addEventListener('click', () => {
      this.sound.playClick();
      const nextHuman = this.humanParticipants[this.activeHumanIdx];
      if (nextHuman) {
        this.openApresSkiPitstop(nextHuman);
      }
    });
    this.el.btnLiftGo.addEventListener('click', () => {
      this.sound.playClick();
      this.launchActiveHumanRace();
    });
    this.el.btnLiftHold.addEventListener('click', () => {
      this.sound.playClick();
      this.liftHoldPaused = !this.liftHoldPaused;
      this.el.btnLiftHold.textContent = this.liftHoldPaused ? t('lift.btnResumeAuto') : t('lift.btnHold');
      if (this.liftHoldPaused) this.board.resetCenterHold();
    });

    // 6) HUD Pause
    document.getElementById('btn-hud-pause')!.addEventListener('click', () => {
      this.togglePause(true);
    });

    // 7) Finish Next
    this.el.btnFinishNext.addEventListener('click', () => {
      this.sound.playClick();
      this.advanceAfterFinish();
    });

    // 8) Podium Actions
    this.el.btnPodiumApres.addEventListener('click', () => {
      this.sound.playClick();
      this.openApresSkiParty();
    });
    this.el.btnPodiumPrimary.addEventListener('click', () => {
      this.sound.playClick();
      if (this.activeGameMode === 'tournament' && this.currentStageIdx + 1 < this.stageQueue.length) {
        this.startStage(this.currentStageIdx + 1, true);
      } else {
        const curStage = this.stageQueue[this.currentStageIdx];
        const next = curStage ? getNextSlope(curStage.slope.id) : null;
        if (next) {
          this.selectedWorldId = next.world.id;
          this.selectedTrainingSlopeId = next.slope.id;
          this.stageQueue = [{ world: next.world, slope: next.slope }];
          this.startStage(0, this.humanParticipants.length > 1);
        }
      }
    });

    document.getElementById('btn-podium-rematch')!.addEventListener('click', () => {
      this.sound.playClick();
      if (this.activeGameMode === 'tournament') {
        this.launchMatch('tournament');
      } else {
        this.startStage(0, this.humanParticipants.length > 1);
      }
    });

    document.getElementById('btn-podium-setup')!.addEventListener('click', () => {
      this.sound.playClick();
      this.engine.setMenuFlyover();
      this.showScreen('match-setup');
    });

    document.getElementById('btn-podium-profiles')!.addEventListener('click', () => {
      this.sound.playClick();
      this.engine.setMenuFlyover();
      this.showScreen('profiles');
    });

    // 9) Off-Piste & Après-Ski Controls
    this.el.btnOffPisteApres.addEventListener('click', () => {
      const activeHuman = this.humanParticipants[this.activeHumanIdx];
      if (!activeHuman) return;
      this.sound.playClick();
      this.offPisteOverlayVisible = false;
      this.el.hudOffPisteCard.hidden = true;
      this.openApresSkiPitstop(activeHuman, 'off-piste');
    });
    this.el.btnOffPisteResume.addEventListener('click', () => {
      this.sound.playClick();
      this.offPisteOverlayVisible = false;
      this.el.hudOffPisteCard.hidden = true;
      this.showScreen('countdown');
      this.engine.resumeAfterOffPiste(3.0);
    });
    document.getElementById('btn-pitstop-cheers')!.addEventListener('click', () => {
      this.recordApresCheers(this.apresPitstopHuman?.id);
    });
    this.el.btnPitstopReturn.addEventListener('click', () => {
      this.sound.playClick();
      if (this.apresPitstopReason === 'off-piste') {
        this.showScreen('countdown');
        this.engine.resumeAfterOffPiste(3.0);
      } else if (this.apresPitstopReason === 'missed-arena') {
        this.engine.returnToFinishOrbit();
        this.renderFinishScreen();
        this.showScreen('finish');
      } else {
        this.launchActiveHumanRace();
      }
    });
    this.el.tabApresTally.addEventListener('click', () => {
      this.sound.playClick();
      this.apresActiveTab = 'tally';
      this.renderApresPartyView();
    });
    this.el.tabApresWheel.addEventListener('click', () => {
      this.sound.playClick();
      this.apresActiveTab = 'wheel';
      this.renderApresPartyView();
    });
    document.getElementById('btn-apres-group-cheers')!.addEventListener('click', () => {
      this.recordApresCheers();
    });
    this.el.btnApresSpin.addEventListener('click', () => {
      this.spinApresWheel();
    });
    document.getElementById('btn-apres-wheel-cheers')!.addEventListener('click', () => {
      this.recordApresCheers();
    });
    document.getElementById('btn-apres-back-podium')!.addEventListener('click', () => {
      this.sound.playClick();
      const st = this.stageQueue[this.currentStageIdx];
      if (st) {
        this.engine.loadWorldAndSlope(st.world, st.slope);
      }
      this.engine.setMenuFlyover();
      this.showScreen('podium');
    });
    document.getElementById('btn-apres-new-game')!.addEventListener('click', () => {
      this.sound.playClick();
      this.engine.setMenuFlyover();
      this.showScreen('match-setup');
    });
    document.getElementById('btn-donate-apres')!.addEventListener('click', () => {
      this.sound.playClick();
      this.openDonateModal();
    });

    // Donate Modal
    document.getElementById('btn-donate-close')!.addEventListener('click', () => {
      this.closeDonateModal();
    });
    document.getElementById('btn-donate-cancel')!.addEventListener('click', () => {
      this.closeDonateModal();
    });
    this.el.modalDonate.addEventListener('click', (e) => {
      if (e.target === this.el.modalDonate) {
        this.closeDonateModal();
      }
    });
    this.el.btnDonateSubmit.addEventListener('click', () => {
      this.handleDonateSubmit();
    });

    // Pause Modal
    document.getElementById('btn-pause-resume')!.addEventListener('click', () => {
      this.togglePause(false);
    });
    document.getElementById('btn-pause-restart')!.addEventListener('click', () => {
      this.togglePause(false);
      this.launchActiveHumanRace();
    });
    document.getElementById('btn-pause-next-driver')!.addEventListener('click', () => {
      this.togglePause(false);
      if (this.humanParticipants.length > 0) {
        this.activeHumanIdx = (this.activeHumanIdx + 1) % this.humanParticipants.length;
        this.enterSchleppliftForActiveHuman();
      }
    });
    this.el.btnPauseApres.addEventListener('click', () => {
      this.togglePause(false);
      this.openApresSkiParty();
    });
    document.getElementById('btn-pause-calibrate')!.addEventListener('click', () => {
      this.openCalibration();
    });
    document.getElementById('btn-pause-setup')!.addEventListener('click', () => {
      this.togglePause(false);
      this.engine.setMenuFlyover();
      this.showScreen('match-setup');
    });

    // Calibration Modal
    document.getElementById('btn-cal-close')!.addEventListener('click', () => {
      this.closeCalibration();
    });
    this.el.btnEspConnect.addEventListener('click', () => {
      void this.board.connect();
    });
    this.el.btnEspDisconnect.addEventListener('click', () => {
      void this.board.disconnect();
    });
    document.getElementById('btn-cal-zero')!.addEventListener('click', () => {
      this.sound.playClick();
      void this.board.sendZero();
    });
    document.getElementById('btn-cal-reset')!.addEventListener('click', () => {
      this.board.resetCalibrationDefaults();
      this.syncCalibrationModalInputs();
    });

    this.el.rangeMaxDeg.addEventListener('input', () => {
      const v = Number(this.el.rangeMaxDeg.value);
      this.board.updateCalibration({ maxRollDeg: v, maxPitchDeg: v });
      this.el.valMaxDeg.textContent = `${v}°`;
    });
    this.el.rangeDeadzone.addEventListener('input', () => {
      const v = Number(this.el.rangeDeadzone.value);
      this.board.updateCalibration({ deadzoneDeg: v });
      this.el.valDeadzone.textContent = `${v}°`;
    });
    this.el.rangeSmoothing.addEventListener('input', () => {
      const v = Number(this.el.rangeSmoothing.value);
      this.board.updateCalibration({ smoothing: v / 100 });
      this.el.valSmoothing.textContent = `${v}%`;
    });
    this.el.chkInvertRoll.addEventListener('change', () => {
      this.board.updateCalibration({ invertRoll: this.el.chkInvertRoll.checked });
    });
    this.el.chkSwapAxes.addEventListener('change', () => {
      this.board.updateCalibration({ swapAxes: this.el.chkSwapAxes.checked });
    });
    this.el.chkUsePitch.addEventListener('change', () => {
      this.board.updateCalibration({ usePitch: this.el.chkUsePitch.checked });
    });
    this.el.chkInvertPitch.addEventListener('change', () => {
      this.board.updateCalibration({ invertPitch: this.el.chkInvertPitch.checked });
    });
    this.el.chkSimActive.addEventListener('change', () => {
      this.board.setSimulation(this.el.chkSimActive.checked, Number(this.el.rangeSimRoll.value), 0);
    });
    this.el.rangeSimRoll.addEventListener('input', () => {
      const deg = Number(this.el.rangeSimRoll.value);
      this.el.valSimRoll.textContent = `${deg}°`;
      if (!this.el.chkSimActive.checked) {
        this.el.chkSimActive.checked = true;
      }
      this.board.setSimulation(true, deg, 0);
    });

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (this.donateOpen) {
          this.closeDonateModal();
          return;
        }
        if (this.calOpen) {
          this.closeCalibration();
          return;
        }
        if ((this.screen === 'racing' || this.screen === 'countdown') && !this.offPisteOverlayVisible) {
          this.togglePause(!this.paused);
        }
      } else if (e.code === 'Space' && !this.calOpen && !this.donateOpen) {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (this.screen === 'lift') {
          e.preventDefault();
          this.launchActiveHumanRace();
        } else if (this.screen === 'apres-ski' && this.apresMode === 'party' && this.apresActiveTab === 'wheel') {
          e.preventDefault();
          this.spinApresWheel();
        }
      } else if (e.code === 'KeyC' && !this.calOpen && !this.donateOpen) {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        this.sound.playClick();
        this.engine.cycleCameraPreset();
        this.syncCameraAndQualityUI();
        if (this.screen === 'racing' || this.screen === 'countdown') {
          this.showHudToast(`📷 ${this.getCameraPresetLabel()}`);
        }
      }
    });
  }

  private getCameraPresetLabel(): string {
    const preset = this.engine.getCameraPreset();
    return preset === 'close'
      ? t('util.cameraClose')
      : preset === 'standard'
        ? t('util.cameraStandard')
        : t('util.cameraWide');
  }

  private getQualityLabel(): string {
    return this.engine.getQuality() === 'ultra' ? t('util.qualityUltra') : t('util.qualityHigh');
  }

  private syncCameraAndQualityUI(): void {
    const camEl = document.getElementById('camera-mode-label');
    if (camEl) camEl.textContent = this.getCameraPresetLabel();
    const qEl = document.getElementById('quality-mode-label');
    if (qEl) qEl.textContent = this.getQualityLabel();
  }

  private ensureAtLeastOneSelectedHuman(): void {
    const profiles = this.profileStore.getProfiles();
    for (const id of Array.from(this.selectedHumanIds)) {
      if (!profiles.some((p) => p.id === id)) {
        this.selectedHumanIds.delete(id);
      }
    }
    if (this.selectedHumanIds.size === 0 && profiles[0]) {
      this.selectedHumanIds.add(profiles[0].id);
    }
  }

  private showScreen(next: ScreenState): void {
    window.clearTimeout(this.missedArenaTimeout);
    this.screen = next;
    const screenMap: Record<ScreenState, HTMLElement> = {
      title: this.el.screens.title,
      profiles: this.el.screens.profiles,
      'match-setup': this.el.screens['match-setup'],
      'mode-select': this.el.screens['mode-select'],
      lift: this.el.screens.lift,
      countdown: this.el.screens.hud,
      racing: this.el.screens.hud,
      finish: this.el.screens.finish,
      podium: this.el.screens.podium,
      'apres-ski': this.el.screens['apres-ski'],
    };

    Object.values(this.el.screens).forEach((el) => el.classList.remove('active'));
    screenMap[next].classList.add('active');

    this.avatarPreview.setActive(next === 'profiles');
    this.engine.setRenderPaused(next === 'profiles');
    this.sound.setApresSkiMusicActive(next === 'apres-ski');
    this.sound.setFinishCrowdActive(next === 'finish' && !this.lastFinishResult?.missedArena);

    if (next === 'profiles') {
      this.renderProfilesScreen();
    } else if (next === 'match-setup') {
      this.renderMatchSetupScreen();
    } else if (next === 'mode-select') {
      this.renderModeSelectScreen();
    }
  }

  // =========================================================================
  // Screen 2: Spieler-Verwaltung & Charakter-Studio
  // =========================================================================
  private renderProfileRosterOnly(): void {
    const profiles = this.profileStore.getProfiles();
    if (!profiles.some((p) => p.id === this.editingProfileId) && profiles[0]) {
      this.editingProfileId = profiles[0].id;
    }

    this.el.profileRosterList.innerHTML = '';
    profiles.forEach((prof) => {
      const av = AVATAR_MAP[prof.avatarId];
      const avText = getAvatarText(prof.avatarId);
      const tierText = getSkillTierText(prof.tier);
      const isActive = prof.id === this.editingProfileId;
      const item = document.createElement('div');
      item.className = `roster-item ${isActive ? 'active' : ''}`;
      item.innerHTML = `
        <div class="roster-item-main">
          <span class="roster-emoji">${av.emoji}</span>
          <div>
            <div class="roster-name">${this.escapeHtml(prof.name)}</div>
            <div class="roster-meta">${this.escapeHtml(avText.label)} · ${this.escapeHtml(tierText.label)}</div>
          </div>
        </div>
        <div class="roster-actions">
          <span class="roster-score-badge">${this.escapeHtml(t('profiles.scoreBadge', { score: prof.stats.totalScore }))}</span>
        </div>
      `;
      item.addEventListener('click', () => {
        this.sound.playClick();
        this.editingProfileId = prof.id;
        this.renderProfilesScreen();
      });

      if (profiles.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'roster-remove';
        delBtn.title = t('profiles.deleteTitle');
        delBtn.textContent = '🗑️';
        delBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.sound.playClick();
          this.profileStore.deleteProfile(prof.id);
          this.selectedHumanIds.delete(prof.id);
          this.ensureAtLeastOneSelectedHuman();
          this.renderProfilesScreen();
        });
        item.querySelector('.roster-actions')!.appendChild(delBtn);
      }

      this.el.profileRosterList.appendChild(item);
    });
  }

  private renderProfilesScreen(): void {
    this.renderProfileRosterOnly();
    const prof = this.profileStore.getById(this.editingProfileId);
    if (!prof) return;

    this.el.inputProfileName.value = prof.name;

    // 3D Turntable
    const avText = getAvatarText(prof.avatarId);
    const hsLabel = getHairStyleLabel(prof.hairStyle);
    this.avatarPreview.setAppearance({
      avatarId: prof.avatarId,
      hairStyle: prof.hairStyle,
      hairColor: prof.hairColor,
    });
    this.el.avatarCaption.textContent = `${avText.label} · ${hsLabel}`;

    // Career Stats Strip
    const st = prof.stats;
    this.el.profileStatsBar.innerHTML = `
      <span>${this.escapeHtml(t('profiles.statScore'))} <strong>${this.escapeHtml(t('profiles.scoreBadge', { score: st.totalScore }))}</strong></span>
      <span>${this.escapeHtml(t('profiles.statRaces'))} <strong>${st.racesCompleted}</strong></span>
      <span>${this.escapeHtml(t('profiles.statTourneys'))} <strong>${st.tournamentsWon}</strong></span>
      <span>🥇${st.goldMedals} 🥈${st.silverMedals} 🥉${st.bronzeMedals}</span>
    `;

    // Skill Tiers
    this.el.tierSelector.innerHTML = '';
    (['kids', 'normal', 'pro'] as SkillTier[]).forEach((tierKey) => {
      const tText = getSkillTierText(tierKey);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tier-btn ${prof.tier === tierKey ? 'active' : ''}`;
      btn.innerHTML = `<span class="tier-btn-title">${this.escapeHtml(tText.label)}</span><span class="tier-btn-desc">${this.escapeHtml(tText.description)}</span>`;
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.profileStore.updateProfile(prof.id, { tier: tierKey });
        this.renderProfilesScreen();
      });
      this.el.tierSelector.appendChild(btn);
    });

    // Category Tabs
    const cats: { id: 'all' | AvatarCategory; label: string }[] = [
      { id: 'all', label: t('profiles.catAll') },
      { id: 'kids', label: t('profiles.catKids') },
      { id: 'family', label: t('profiles.catFamily') },
      { id: 'funny', label: t('profiles.catFunny') },
    ];
    this.el.avatarCatTabs.innerHTML = '';
    cats.forEach((c) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `cat-tab ${this.avatarCategoryFilter === c.id ? 'active' : ''}`;
      tab.textContent = c.label;
      tab.addEventListener('click', () => {
        this.sound.playClick();
        this.avatarCategoryFilter = c.id;
        this.renderProfilesScreen();
      });
      this.el.avatarCatTabs.appendChild(tab);
    });

    // Avatar Grid
    this.el.avatarGrid.innerHTML = '';
    const filteredAvatars =
      this.avatarCategoryFilter === 'all'
        ? AVATARS
        : AVATARS.filter((a) => a.category === this.avatarCategoryFilter);

    filteredAvatars.forEach((a) => {
      const avTextItem = getAvatarText(a.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `avatar-card ${prof.avatarId === a.id ? 'active' : ''}`;
      btn.innerHTML = `
        <div class="avatar-card-top">
          <span class="avatar-swatch" style="background:${a.jacketColor}"></span>
          <span>${a.emoji} ${this.escapeHtml(avTextItem.label)}</span>
        </div>
        <span class="avatar-card-tag">${this.escapeHtml(avTextItem.tagline)}</span>
      `;
      btn.addEventListener('click', () => {
        this.sound.playClick();
        const prevDefault = AVATAR_MAP[prof.avatarId]?.defaultName;
        const nextName = !prof.name || prof.name === prevDefault ? a.defaultName : prof.name;
        this.profileStore.updateProfile(prof.id, {
          name: nextName,
          avatarId: a.id as AvatarId,
          hairStyle: a.defaultHairStyle,
          hairColor: a.defaultHairColor,
        });
        this.renderProfilesScreen();
      });
      this.el.avatarGrid.appendChild(btn);
    });

    // Hairstyles Grid
    this.el.hairStyleGrid.innerHTML = '';
    HAIR_STYLES.forEach((h) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hair-chip ${prof.hairStyle === h.id ? 'active' : ''}`;
      btn.textContent = `${h.emoji} ${getHairStyleLabel(h.id)}`;
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.profileStore.updateProfile(prof.id, { hairStyle: h.id as HairStyleId });
        this.renderProfilesScreen();
      });
      this.el.hairStyleGrid.appendChild(btn);
    });

    // Hair Colors Grid
    this.el.hairColorGrid.innerHTML = '';
    HAIR_COLORS.forEach((c) => {
      const colorLabel = getHairColorLabel(c.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch-btn ${prof.hairColor === c.id ? 'active' : ''}`;
      btn.style.background = c.swatchCss;
      btn.title = colorLabel;
      btn.setAttribute('aria-label', t('profiles.hairColorAria', { color: colorLabel }));
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.profileStore.updateProfile(prof.id, { hairColor: c.id as HairColorId });
        this.renderProfilesScreen();
      });
      this.el.hairColorGrid.appendChild(btn);
    });
  }

  // =========================================================================
  // Screen 3: Schritt 1 — Teilnehmer, KI-Gegner & Rennort
  // =========================================================================
  private renderMatchSetupScreen(): void {
    this.ensureAtLeastOneSelectedHuman();
    const profiles = this.profileStore.getProfiles();
    const world = WORLD_MAP[this.selectedWorldId] ?? WORLDS[0];
    this.engine.loadWorldAndSlope(world, world.slopes[0]);
    this.engine.setMenuFlyover();

    // 1) Menschliche Spieler wählen
    this.el.setupHumanList.innerHTML = '';
    profiles.forEach((p) => {
      const av = AVATAR_MAP[p.avatarId];
      const avText = getAvatarText(p.avatarId);
      const tierLabel = getSkillTierText(p.tier).label;
      const ptsStr = t('profiles.scoreBadge', { score: p.stats.totalScore });
      const selected = this.selectedHumanIds.has(p.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `toggle-card ${selected ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="toggle-card-left">
          <span class="toggle-check">${selected ? '✓' : ''}</span>
          <span style="font-size:1.45rem">${av.emoji}</span>
          <div>
            <div class="roster-name">${this.escapeHtml(p.name)}</div>
            <div class="roster-meta">${this.escapeHtml(avText.label)} · ${this.escapeHtml(tierLabel)} · ${this.escapeHtml(ptsStr)}</div>
          </div>
        </div>
      `;
      card.addEventListener('click', () => {
        this.sound.playClick();
        if (this.selectedHumanIds.has(p.id)) {
          if (this.selectedHumanIds.size > 1) {
            this.selectedHumanIds.delete(p.id);
          }
        } else {
          this.selectedHumanIds.add(p.id);
        }
        this.renderMatchSetupScreen();
      });
      this.el.setupHumanList.appendChild(card);
    });

    // 2) Computer-Gegner wählen (nur im 1-Spieler-Solomodus gegen den Computer!)
    const isSoloHuman = this.selectedHumanIds.size <= 1;
    if (!isSoloHuman && this.selectedAiIds.size > 0) {
      this.selectedAiIds.clear();
    }
    this.el.setupAiCount.textContent = isSoloHuman
      ? t('setup.aiCount', { count: this.selectedAiIds.size })
      : t('setup.aiSoloOnly');
    this.el.setupAiList.innerHTML = '';
    AI_RACERS.forEach((ai) => {
      const av = AVATAR_MAP[ai.avatarId];
      const aiText = getAiRacerText(ai.id);
      const selected = isSoloHuman && this.selectedAiIds.has(ai.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.disabled = !isSoloHuman;
      card.className = `toggle-card ${selected ? 'selected' : ''}`;
      if (!isSoloHuman) {
        card.style.opacity = '0.42';
        card.style.cursor = 'not-allowed';
      }
      card.innerHTML = `
        <div class="toggle-card-left">
          <span class="toggle-check">${selected ? '✓' : ''}</span>
          <span style="font-size:1.4rem">${av.emoji}</span>
          <div>
            <div class="roster-name">🤖 ${this.escapeHtml(aiText.name)}</div>
            <div class="roster-meta">${this.escapeHtml(aiText.tagline)}</div>
          </div>
        </div>
        <span class="ai-diff-badge">${this.escapeHtml(getAiDiffLabel(ai.difficulty))}</span>
      `;
      card.addEventListener('click', () => {
        if (!isSoloHuman) return;
        this.sound.playClick();
        if (this.selectedAiIds.has(ai.id)) {
          this.selectedAiIds.delete(ai.id);
        } else {
          this.selectedAiIds.add(ai.id);
        }
        this.renderMatchSetupScreen();
      });
      this.el.setupAiList.appendChild(card);
    });

    // 3) Rennort / Welt wählen
    this.el.setupWorldList.innerHTML = '';
    WORLDS.forEach((w) => {
      const wText = getWorldText(w.id);
      const selected = w.id === this.selectedWorldId;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `world-pick-card ${selected ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="world-pick-head">
          <span>${this.escapeHtml(wText.name)}</span>
          <span class="world-pick-badge">${this.escapeHtml(wText.badgeText)}</span>
        </div>
        <span class="world-pick-desc">${this.escapeHtml(wText.shortDesc)}</span>
      `;
      card.addEventListener('click', () => {
        this.sound.playClick();
        this.selectedWorldId = w.id;
        this.selectedTrainingSlopeId = w.slopes[0].id;
        this.renderMatchSetupScreen();
      });
      this.el.setupWorldList.appendChild(card);
    });
  }

  // =========================================================================
  // Screen 4: Schritt 2 — Training vs. Turnier
  // =========================================================================
  private renderModeSelectScreen(): void {
    const world = WORLD_MAP[this.selectedWorldId] ?? WORLDS[0];
    const worldName = getWorldText(world.id).name;
    if (!world.slopes.some((s) => s.id === this.selectedTrainingSlopeId)) {
      this.selectedTrainingSlopeId = world.slopes[0].id;
    }

    const humanNames = this.profileStore
      .getProfiles()
      .filter((p) => this.selectedHumanIds.has(p.id))
      .map((p) => `${AVATAR_MAP[p.avatarId].emoji} ${this.escapeHtml(p.name)}`)
      .join(', ');

    this.el.modeSummaryBar.innerHTML = `
      <span><strong>${this.escapeHtml(t('mode.summaryPlayers'))}</strong> ${humanNames}</span>
      <span><strong>${this.escapeHtml(t('mode.summaryAi'))}</strong> ${this.selectedAiIds.size}</span>
      <span><strong>${this.escapeHtml(t('mode.summaryWorld'))}</strong> ${this.escapeHtml(worldName)}</span>
    `;

    // Training Pistenliste
    this.el.trainingSlopeList.innerHTML = '';
    world.slopes.forEach((s) => {
      const sText = getSlopeText(s.id);
      const stars = '★'.repeat(s.difficulty) + '☆'.repeat(5 - s.difficulty);
      const best = this.profileStore.getOverallBestForSlope(s.id);
      const bestStr = best
        ? t('mode.recordBest', { time: formatTime(best.time), name: best.playerName })
        : t('mode.noRecord');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slope-pick-btn ${s.id === this.selectedTrainingSlopeId ? 'selected' : ''}`;
      btn.innerHTML = `
        <div class="slope-pick-top">
          <span>${s.order}. ${this.escapeHtml(sText.name)}</span>
          <span class="slope-stars">${stars}</span>
        </div>
        <div class="slope-pick-meta">
          <span>${this.escapeHtml(t('mode.slopeMeta', { length: s.length, gates: s.gateCount, subtitle: sText.subtitle }))}</span>
          <span>${this.escapeHtml(bestStr)}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.selectedTrainingSlopeId = s.id;
        this.renderModeSelectScreen();
      });
      this.el.trainingSlopeList.appendChild(btn);
    });

    // Turnier-Format
    const formats: { id: TournamentFormat; title: string; sub: string }[] = [
      { id: 'world-cup', title: t('mode.fmtWorldCup', { world: worldName }), sub: t('mode.fmtWorldCupSub') },
      { id: 'grand-tour', title: t('mode.fmtGrandTour'), sub: t('mode.fmtGrandTourSub') },
    ];
    this.el.tournamentFormatTabs.innerHTML = '';
    formats.forEach((fmt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `format-tab ${this.tournamentFormat === fmt.id ? 'selected' : ''}`;
      btn.innerHTML = `<span class="format-tab-title">${this.escapeHtml(fmt.title)}</span><span class="format-tab-sub">${this.escapeHtml(fmt.sub)}</span>`;
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.tournamentFormat = fmt.id;
        this.renderModeSelectScreen();
      });
      this.el.tournamentFormatTabs.appendChild(btn);
    });

    const stages = this.buildTournamentStages();
    this.el.tournamentStagesPreview.innerHTML = '';
    stages.forEach((st, idx) => {
      const row = document.createElement('div');
      row.className = 'stage-preview-row';
      row.innerHTML = `
        <span><strong>${this.escapeHtml(t('mode.stageLabel', { num: idx + 1 }))}</strong> ${this.escapeHtml(getWorldText(st.world.id).name)} · ${this.escapeHtml(getSlopeText(st.slope.id).name)}</span>
        <span class="slope-stars">${'★'.repeat(st.slope.difficulty)}</span>
      `;
      this.el.tournamentStagesPreview.appendChild(row);
    });

    // Après-Ski & Schlepplift-Pannen Option
    this.el.chkApresSki.checked = this.apresSkiEnabled;
    this.el.apresIntensityBar.innerHTML = '';
    this.el.apresIntensityBar.style.opacity = this.apresSkiEnabled ? '1' : '0.45';
    (['cozy', 'party', 'wild'] as ApresSkiIntensity[]).forEach((level) => {
      const cfg = getApresIntensityText(level);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `intensity-pill ${this.apresIntensity === level ? 'active' : ''}`;
      pill.disabled = !this.apresSkiEnabled;
      pill.title = cfg.desc;
      pill.textContent = cfg.label;
      pill.addEventListener('click', () => {
        this.sound.playClick();
        this.apresIntensity = level;
        this.renderModeSelectScreen();
      });
      this.el.apresIntensityBar.appendChild(pill);
    });
  }

  private buildTournamentStages(): StageItem[] {
    const world = WORLD_MAP[this.selectedWorldId] ?? WORLDS[0];
    if (this.tournamentFormat === 'world-cup') {
      return world.slopes.map((slope) => ({ world, slope }));
    }
    return WORLDS.map((w, idx) => ({
      world: w,
      slope: w.slopes[idx === 0 ? 0 : idx === 3 ? 2 : 1],
    }));
  }

  // =========================================================================
  // Match, Etappen, Schlepplift & Podium-Logik
  // =========================================================================
  private launchMatch(mode: GameMode): void {
    this.activeGameMode = mode;
    this.ensureAtLeastOneSelectedHuman();

    const profiles = this.profileStore.getProfiles();
    this.humanParticipants = profiles
      .filter((p) => this.selectedHumanIds.has(p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        hairStyle: p.hairStyle,
        hairColor: p.hairColor,
        tier: p.tier,
        color: p.color,
        isAi: false,
      }));

    // Computer-Gegner fahren nur im 1-Spieler-Solomodus (gegen die Uhr in der Wertung)
    const allowAi = this.humanParticipants.length <= 1;
    this.aiParticipants = allowAi
      ? AI_RACERS.filter((ai) => this.selectedAiIds.has(ai.id)).map((ai) => ({
          id: ai.id,
          name: getAiRacerText(ai.id).name,
          avatarId: ai.avatarId,
          hairStyle: ai.hairStyle,
          hairColor: ai.hairColor,
          tier: ai.difficulty === 'easy' ? 'kids' : ai.difficulty === 'pro' ? 'pro' : 'normal',
          color: ai.color,
          isAi: true,
          aiDifficulty: ai.difficulty,
        }))
      : [];

    const world = WORLD_MAP[this.selectedWorldId] ?? WORLDS[0];
    if (mode === 'training') {
      const slope = world.slopes.find((s) => s.id === this.selectedTrainingSlopeId) ?? world.slopes[0];
      this.stageQueue = [{ world, slope }];
    } else {
      this.stageQueue = this.buildTournamentStages();
    }

    this.tournamentTotals = {};
    [...this.humanParticipants, ...this.aiParticipants].forEach((part) => {
      this.tournamentTotals[part.id] = { participant: part, points: 0 };
    });

    this.tournamentStats = {};
    this.humanParticipants.forEach((h) => {
      this.tournamentStats[h.id] = {
        participant: h,
        points: 0,
        totalGatesHit: 0,
        totalGatesPossible: 0,
        totalCrashes: 0,
        bestSpeedKmh: 0,
        liftFalls: 0,
        offPisteFalls: 0,
        drinksTaken: 0,
      };
    });

    this.consecutiveSafeLifts = 0;
    this.apresMugsToasted = 0;

    // Bei 2+ echten Spielern startet bereits der erste Aufstieg über den Schlepplift,
    // damit klar ist, wer zuerst auf den Gyro-Controller steigt!
    this.startStage(0, this.humanParticipants.length > 1);
  }

  private startStage(stageIdx: number, viaLift: boolean): void {
    this.currentStageIdx = stageIdx;
    this.stageHumanResults = [];
    this.activeHumanIdx = 0;

    const stage = this.stageQueue[stageIdx];
    if (!stage) return;

    const terrain = new TerrainMath(stage.slope);
    const offsets = [-2.6, 2.6, -4.4, 4.4, -6.0, 6.0];
    this.stageAiRuns = this.aiParticipants.map((ai, idx) => ({
      participant: ai,
      run: simulateAiRun(ai, terrain, stage.slope, idx + stageIdx * 7 + 1),
      startOffsetLat: offsets[idx % offsets.length],
    }));

    if (viaLift) {
      this.enterSchleppliftForActiveHuman();
    } else {
      this.launchActiveHumanRace();
    }
  }

  private renderLiftTexts(): void {
    const stage = this.stageQueue[this.currentStageIdx];
    const nextHuman = this.humanParticipants[this.activeHumanIdx];
    if (!stage || !nextHuman) return;

    const avatar = AVATAR_MAP[nextHuman.avatarId];
    if (this.liftHasFallen) {
      const drink = getDrinkMeta(nextHuman.tier);
      const quips = getLiftFallQuips();
      const quip = quips[this.lastLiftQuipIdx % quips.length];
      this.el.liftTopBanner.classList.add('lift-alert-mode');
      this.el.liftTag.textContent = t('lift.fallTag');
      this.el.liftNextTitle.textContent = t('lift.fallTitle', { emoji: avatar.emoji, name: nextHuman.name });
      this.el.liftBestHint.textContent = quip;
      this.el.liftPromptHeading.textContent = t('lift.fallPrompt', {
        drinkEmoji: drink.emoji,
        drinkLabel: drink.label,
      });
      this.el.liftStatusText.textContent = t('lift.fallStatus');
      this.el.btnLiftToApres.hidden = false;
      this.el.btnLiftGo.textContent = t('lift.fallBtnGo');
      this.el.btnLiftHold.hidden = true;
    } else {
      this.el.liftTopBanner.classList.remove('lift-alert-mode');
      this.el.liftTag.textContent = t('lift.tag');
      this.el.liftPromptHeading.textContent = t('lift.promptHeading');
      this.el.btnLiftToApres.hidden = true;
      this.el.btnLiftGo.textContent = t('lift.btnGo');
      this.el.btnLiftHold.hidden = false;
      this.el.btnLiftHold.textContent = this.liftHoldPaused ? t('lift.btnResumeAuto') : t('lift.btnHold');
      this.el.liftNextTitle.textContent = t('lift.nextDriver', { emoji: avatar.emoji, name: nextHuman.name });

      const best = this.getBestGhostRun();
      this.el.liftBestHint.textContent = best
        ? t('lift.bestHint', { time: formatTime(best.finalTime), name: best.participantName })
        : `${getWorldText(stage.world.id).name} · ${getSlopeText(stage.slope.id).name}`;
    }
  }

  private enterSchleppliftForActiveHuman(): void {
    const stage = this.stageQueue[this.currentStageIdx];
    const nextHuman = this.humanParticipants[this.activeHumanIdx];
    if (!stage || !nextHuman) return;

    this.liftHasFallen = false;
    this.liftHoldPaused = false;
    this.board.resetCenterHold();
    this.el.liftAutoFill.style.width = '0%';
    this.renderLiftTexts();

    // Zufälliger Schlepplift-Abflug (nur wenn im Turnier mit Après-Ski aktiviert)
    let willFall = false;
    if (this.activeGameMode === 'tournament' && this.apresSkiEnabled) {
      const cfg = APRES_INTENSITY_CONFIG[this.apresIntensity];
      const boostedChance = Math.min(0.92, cfg.liftFallChance + (this.consecutiveSafeLifts >= 2 ? 0.25 : 0));
      willFall = Math.random() < boostedChance;
      this.consecutiveSafeLifts = willFall ? 0 : this.consecutiveSafeLifts + 1;
    }

    this.engine.startLiftScene(stage.world, nextHuman, willFall);
    this.showScreen('lift');
  }

  private launchActiveHumanRace(): void {
    window.clearTimeout(this.missedArenaTimeout);
    const stage = this.stageQueue[this.currentStageIdx];
    const participant = this.humanParticipants[this.activeHumanIdx];
    if (!stage || !participant) return;

    const avatar = AVATAR_MAP[participant.avatarId];
    this.el.hudEmoji.textContent = avatar.emoji;
    this.el.hudPlayerName.textContent = participant.name;
    this.el.hudSlopeName.textContent = `${getWorldText(stage.world.id).name} · ${getSlopeText(stage.slope.id).name}`;
    this.el.hudModeBadge.textContent =
      this.activeGameMode === 'tournament'
        ? t('hud.modeTourney', { cur: this.currentStageIdx + 1, total: this.stageQueue.length })
        : t('hud.modeTraining');
    this.el.hudTimer.textContent = '00:00.00';
    this.el.hudSplit.textContent = '';
    this.el.hudSpeed.textContent = '0 km/h';
    this.el.hudGates.textContent = `0 / ${stage.slope.gateCount}`;
    this.el.hudPoints.textContent = t('podium.pts', { pts: 0 });
    this.el.hudPoints.style.color = '';
    this.el.hudProgressFill.style.width = '0%';
    this.offPisteOverlayVisible = false;
    this.lastOffPisteInfo = null;
    this.el.hudOffPisteCard.hidden = true;
    this.el.hudEdgeWarning.hidden = true;

    const ghostRun = this.getBestGhostRun();
    const spectators = this.buildArenaSpectators(participant.id, participant.avatarId);
    this.showScreen('countdown');
    this.engine.startRace(stage.world, stage.slope, participant, ghostRun, [], spectators);
  }

  private buildArenaSpectators(activeId?: string, activeAvatarId?: AvatarId): RaceParticipant[] {
    const list: RaceParticipant[] = [];
    const seenIds = new Set<string>();
    if (activeId) seenIds.add(activeId);

    // 1) Alle anderen aktiven menschlichen Mitspieler im Match (stehen ganz vorne!)
    for (const h of this.humanParticipants) {
      if (!seenIds.has(h.id)) {
        seenIds.add(h.id);
        list.push(h);
      }
    }

    // 2) Ausgewählte KI-Gegner im Match
    for (const ai of this.aiParticipants) {
      if (!seenIds.has(ai.id)) {
        seenIds.add(ai.id);
        list.push(ai);
      }
    }

    // 3) Weitere gespeicherte Familien-/Spielerprofile
    for (const p of this.profileStore.getProfiles()) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        list.push({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
          hairStyle: p.hairStyle,
          hairColor: p.hairColor,
          tier: p.tier,
          color: p.color,
          isAi: false,
        });
      }
    }

    // 4) Auf mindestens 6 jubelnde Figuren auffüllen, damit auch im Solo-Training Stimmung in der Ziel-Arena herrscht!
    const usedAvatars = new Set<AvatarId>(list.map((p) => p.avatarId));
    if (activeAvatarId) usedAvatars.add(activeAvatarId);
    const fanFavorites: AvatarId[] = [
      'yeti',
      'penguin',
      'santa',
      'grandma-helga',
      'dino-rexi',
      'unicorn-flocke',
      'dad-retro',
      'elf-wuschel',
    ];
    for (const avId of fanFavorites) {
      if (list.length >= 6) break;
      if (usedAvatars.has(avId)) continue;
      const def = AVATAR_MAP[avId];
      if (!def) continue;
      usedAvatars.add(avId);
      list.push({
        id: `arena-fan-${avId}`,
        name: getAvatarText(avId).label,
        avatarId: avId,
        hairStyle: def.defaultHairStyle,
        hairColor: def.defaultHairColor,
        tier: def.category === 'kids' ? 'kids' : 'normal',
        color: PLAYER_COLORS[list.length % PLAYER_COLORS.length],
        isAi: true,
      });
    }

    return list.slice(0, 8);
  }

  private getBestGhostRun(): RunResult | null {
    if (this.stageHumanResults.length > 0) {
      return this.stageHumanResults.reduce((best, cur) => (cur.finalTime < best.finalTime ? cur : best));
    }
    if (this.stageAiRuns.length > 0) {
      return this.stageAiRuns.reduce((best, cur) => (cur.run.finalTime < best.run.finalTime ? cur : best)).run;
    }
    return null;
  }

  public handleEngineEvent(event: EngineEvent): void {
    if (event.type === 'countdown') {
      if (event.step > 0) {
        this.el.countdownBanner.textContent = String(event.step);
        this.el.countdownBanner.classList.add('visible');
      } else {
        this.el.countdownBanner.textContent = t('hud.go');
        this.el.countdownBanner.classList.add('visible');
        this.screen = 'racing';
        setTimeout(() => {
          this.el.countdownBanner.classList.remove('visible');
        }, 700);
      }
      return;
    }

    if (event.type === 'gate-pass') {
      const comboSuffix = event.combo >= 3 ? t('hud.gateCombo', { combo: event.combo }) : '';
      this.showHudToast(`${t('hud.gateHit', { pts: event.pointsDelta })}${comboSuffix}`);
      return;
    }

    if (event.type === 'gate-miss') {
      this.showHudToast(t('hud.gateMiss', { pts: event.penaltyPoints }));
      return;
    }

    if (event.type === 'jump') {
      this.showHudToast(t('hud.jump'));
      return;
    }

    if (event.type === 'off-piste-fall') {
      const participant = this.humanParticipants[this.activeHumanIdx];
      if (event.phase === 'launch') {
        this.el.hudEdgeWarning.hidden = true;
        this.showHudToast(
          event.reason === 'cliff-curve'
            ? t('hud.offPisteLaunchCliff', { speed: event.speedKmh })
            : t('hud.offPisteLaunchDeep')
        );
      } else {
        if (participant && this.tournamentStats[participant.id]) {
          this.tournamentStats[participant.id].offPisteFalls += 1;
        }
        const quips = getOffPisteQuips(event.reason);
        this.lastOffPisteInfo = {
          reason: event.reason,
          speedKmh: event.speedKmh,
          quipIdx: Math.floor(Math.random() * quips.length),
        };
        this.offPisteOverlayVisible = true;
        this.renderOffPisteCard();
        this.el.hudOffPisteCard.hidden = false;
      }
      return;
    }

    if (event.type === 'lift-fall') {
      const nextHuman = this.humanParticipants[this.activeHumanIdx];
      if (!nextHuman) return;
      this.liftHasFallen = true;
      this.liftHoldPaused = true;
      this.board.resetCenterHold();
      this.el.liftAutoFill.style.width = '0%';

      if (this.tournamentStats[nextHuman.id]) {
        this.tournamentStats[nextHuman.id].liftFalls += 1;
      }

      const quips = getLiftFallQuips();
      this.lastLiftQuipIdx = Math.floor(Math.random() * quips.length);
      this.renderLiftTexts();
      return;
    }

    if (event.type === 'crash') {
      const msg =
        event.kind === 'snowman'
          ? t('hud.crashSnowman')
          : event.kind === 'tree'
            ? t('hud.crashTree')
            : t('hud.crashRock');
      this.showHudToast(msg);
      return;
    }

    if (event.type === 'finish') {
      this.onRunFinished(event.result);
    }
  }

  private renderOffPisteCard(): void {
    const info = this.lastOffPisteInfo;
    const participant = this.humanParticipants[this.activeHumanIdx];
    if (!info || !participant) return;

    const quips = getOffPisteQuips(info.reason);
    const drink = getDrinkMeta(participant.tier);
    const mustDrink = !(this.activeGameMode === 'tournament' && !this.apresSkiEnabled);

    this.el.offPisteKicker.textContent = t('offpiste.kicker', { speed: info.speedKmh });
    this.el.offPisteTitle.textContent = t(
      info.reason === 'cliff-curve' ? 'offpiste.titleCliff' : 'offpiste.titleDeep'
    );
    this.el.offPisteQuip.textContent = quips[info.quipIdx % quips.length];

    this.el.btnOffPisteApres.textContent = `${drink.emoji} ${t('offpiste.btnApres').replace(/^🥃\s*/, '')}`;
    this.el.btnOffPisteResume.textContent = t('offpiste.btnResume');
    this.el.btnOffPisteApres.hidden = !mustDrink;
    this.el.btnOffPisteResume.hidden = mustDrink;
  }

  public handleHudUpdate(stats: HudLiveStats): void {
    this.el.hudTimer.textContent = formatTime(stats.elapsedSec);
    this.el.hudSpeed.textContent = `${stats.speedKmh} km/h`;
    this.el.hudGates.textContent = `${stats.gatesHit} / ${stats.gatesTotal}`;
    const ptsPrefix = stats.gatePoints > 0 ? '+' : '';
    this.el.hudPoints.textContent = t('podium.pts', { pts: `${ptsPrefix}${stats.gatePoints}` });
    this.el.hudPoints.style.color =
      stats.gatePoints > 0 ? '#4ade80' : stats.gatePoints < 0 ? '#f87171' : '';
    this.el.hudProgressFill.style.width = `${Math.round(stats.progress * 100)}%`;

    if (stats.edgeDanger === -1) {
      this.el.hudEdgeWarning.textContent = t('hud.edgeDangerLeft');
      this.el.hudEdgeWarning.hidden = false;
    } else if (stats.edgeDanger === 1) {
      this.el.hudEdgeWarning.textContent = t('hud.edgeDangerRight');
      this.el.hudEdgeWarning.hidden = false;
    } else {
      this.el.hudEdgeWarning.hidden = true;
    }

    if (stats.ghostDeltaSec !== null) {
      const sign = stats.ghostDeltaSec <= 0 ? '-' : '+';
      const val = Math.abs(stats.ghostDeltaSec).toFixed(2);
      this.el.hudSplit.textContent = t('hud.ghostSplit', { sign, val });
      this.el.hudSplit.className = `hud-split ${stats.ghostDeltaSec <= 0 ? 'split-ahead' : 'split-behind'}`;
    } else {
      this.el.hudSplit.textContent =
        stats.gateBonusSec > 0 ? t('hud.gateBonus', { val: stats.gateBonusSec.toFixed(1) }) : '';
      this.el.hudSplit.className = 'hud-split split-ahead';
    }
  }

  private showHudToast(text: string): void {
    window.clearTimeout(this.toastTimeout);
    this.el.hudToast.textContent = text;
    this.el.hudToast.classList.add('visible');
    this.toastTimeout = window.setTimeout(() => {
      this.el.hudToast.classList.remove('visible');
    }, 1150);
  }

  private renderFinishScreen(): void {
    const result = this.lastFinishResult;
    if (!result) return;
    const participant = this.lastFinishParticipant;

    if (participant) {
      const avatar = AVATAR_MAP[participant.avatarId];
      this.el.finishPlayerTitle.textContent = t('finish.playerTitle', {
        emoji: avatar.emoji,
        name: participant.name,
      });
    }

    this.el.finishKicker.textContent =
      result.crashes === 0 ? t('finish.kickerClean') : t('finish.kickerFinish');
    this.el.finishRawTime.textContent = formatTime(result.rawTime);
    this.el.finishGateBonus.textContent = `-${result.gateBonusSec.toFixed(2)} s`;
    this.el.finishFinalTime.textContent = formatTime(result.finalTime);
    this.el.finishMaxSpeed.textContent = `${result.maxSpeedKmh} km/h`;
    const gatePtsFormatted =
      result.gatePoints >= 0 ? `+${result.gatePoints}` : String(result.gatePoints);
    this.el.finishGatesSummary.textContent = t('finish.summary', {
      hit: result.gatesHit,
      total: result.gatesTotal,
      missed: result.gatesMissed,
      pts: gatePtsFormatted,
      crashes: result.crashes,
    });

    const hasMoreHumans = this.activeHumanIdx + 1 < this.humanParticipants.length;
    this.el.btnFinishNext.textContent = hasMoreHumans ? t('finish.btnNextDriver') : t('finish.btnToResults');
  }

  private onRunFinished(result: RunResult): void {
    const participant = this.humanParticipants[this.activeHumanIdx] ?? null;
    const existingIdx = this.stageHumanResults.findIndex((r) => r.playerId === result.playerId);
    if (existingIdx >= 0) {
      this.stageHumanResults[existingIdx] = result;
    } else {
      this.stageHumanResults.push(result);
    }

    const st = this.tournamentStats[result.playerId];
    if (st) {
      st.totalGatesHit += result.gatesHit;
      st.totalGatesPossible += result.gatesTotal;
      st.totalCrashes += result.crashes;
      st.bestSpeedKmh = Math.max(st.bestSpeedKmh, result.maxSpeedKmh);
    }

    this.lastFinishResult = result;
    this.lastFinishParticipant = participant;

    // Neben der Ziel-Arena durchs Ziel geschossen? Zeit & Punkte bleiben voll erhalten,
    // aber nach kurzem Brems-Rutscher geht es zur Strafrunde an die Schirmbar!
    if (result.missedArena && participant) {
      this.showHudToast(t('hud.missedArenaToast'));
      window.clearTimeout(this.missedArenaTimeout);
      this.missedArenaTimeout = window.setTimeout(() => {
        this.openApresSkiPitstop(participant, 'missed-arena');
      }, 1300);
      return;
    }

    this.renderFinishScreen();
    this.showScreen('finish');
  }

  private advanceAfterFinish(): void {
    if (this.activeHumanIdx + 1 < this.humanParticipants.length) {
      this.activeHumanIdx++;
      this.enterSchleppliftForActiveHuman();
    } else {
      this.finalizeStageAndShowPodium();
    }
  }

  private renderPodiumScreen(): void {
    const stage = this.stageQueue[this.currentStageIdx];
    if (!stage) return;

    const worldName = getWorldText(stage.world.id).name;
    const slopeName = getSlopeText(stage.slope.id).name;
    const allStageRuns = this.lastPodiumAllStageRuns;
    const tourneyStandings = this.lastPodiumTourneyStandings;
    const isFinalTournamentStage = this.lastPodiumIsFinal;

    const findParticipant = (id: string): RaceParticipant | undefined =>
      this.humanParticipants.find((h) => h.id === id) ?? this.aiParticipants.find((a) => a.id === id);

    if (this.activeGameMode === 'tournament') {
      this.el.podiumTitle.textContent = isFinalTournamentStage
        ? t('podium.titleFinalTourney')
        : t('podium.titleStage', {
            cur: this.currentStageIdx + 1,
            total: this.stageQueue.length,
            slope: slopeName,
          });
      this.el.podiumSubtitle.textContent = isFinalTournamentStage
        ? t('podium.subFinalTourney', {
            name: tourneyStandings[0]?.participant.name ?? '',
            pts: tourneyStandings[0]?.points ?? 0,
          })
        : t('podium.subStage', { world: worldName });
    } else {
      this.el.podiumTitle.textContent = t('podium.titleTraining', { slope: slopeName });
      this.el.podiumSubtitle.textContent = t('podium.subTraining', { world: worldName });
    }

    this.el.podiumStages.innerHTML = '';
    const podiumSrc = isFinalTournamentStage
      ? tourneyStandings.map((entry) => ({
          id: entry.participant.id,
          name: entry.participant.name,
          isAi: entry.participant.isAi,
          metric: t('podium.pts', { pts: entry.points }),
        }))
      : allStageRuns.map((r) => ({
          id: r.playerId,
          name: r.participantName,
          isAi: r.isAi,
          metric: formatTime(r.finalTime),
        }));

    const layoutOrder = podiumSrc.length >= 3 ? [1, 0, 2] : podiumSrc.length === 2 ? [1, 0] : [0];
    const medals = ['🥇', '🥈', '🥉'];
    layoutOrder.forEach((rankIdx) => {
      const entry = podiumSrc[rankIdx];
      if (!entry) return;
      const part = findParticipant(entry.id);
      const emoji = part ? AVATAR_MAP[part.avatarId].emoji : '⛷️';
      const step = document.createElement('div');
      step.className = `podium-step podium-step-${rankIdx + 1}`;
      step.innerHTML = `
        <span class="podium-medal">${medals[rankIdx] ?? `${rankIdx + 1}.`}</span>
        <span style="font-size:1.75rem">${emoji}</span>
        <span class="podium-name">${entry.isAi ? '🤖 ' : ''}${this.escapeHtml(entry.name)}</span>
        <span class="podium-time">${this.escapeHtml(entry.metric)}</span>
      `;
      this.el.podiumStages.appendChild(step);
    });

    this.el.podiumLeftHeading.textContent = t('podium.leftHeading', { slope: slopeName });
    this.el.podiumRunTable.innerHTML = '';
    allStageRuns.forEach((res, idx) => {
      const part = findParticipant(res.playerId);
      const emoji = part ? AVATAR_MAP[part.avatarId].emoji : '⛷️';
      const row = document.createElement('div');
      row.className = 'rank-row';
      const ptsDisplay =
        res.pointsEarned >= 0
          ? t('podium.ptsPlus', { pts: res.pointsEarned })
          : t('podium.pts', { pts: res.pointsEarned });
      row.innerHTML = `
        <span>${idx + 1}. ${res.isAi ? '🤖 ' : ''}${emoji} ${this.escapeHtml(res.participantName)}</span>
        <span>${formatTime(res.finalTime)} · <strong>${this.escapeHtml(ptsDisplay)}</strong></span>
      `;
      this.el.podiumRunTable.appendChild(row);
    });

    this.el.podiumCupTable.innerHTML = '';
    if (this.activeGameMode === 'tournament') {
      this.el.podiumRightHeading.textContent = t('podium.rightTourney');
      tourneyStandings.forEach((entry, idx) => {
        const emoji = AVATAR_MAP[entry.participant.avatarId].emoji;
        const row = document.createElement('div');
        row.className = 'rank-row';
        row.innerHTML = `
          <span>${idx + 1}. ${entry.participant.isAi ? '🤖 ' : ''}${emoji} ${this.escapeHtml(entry.participant.name)}</span>
          <strong>${this.escapeHtml(t('podium.pts', { pts: entry.points }))}</strong>
        `;
        this.el.podiumCupTable.appendChild(row);
      });
    } else {
      this.el.podiumRightHeading.textContent = t('podium.rightFamily');
      const sortedProfiles = [...this.profileStore.getProfiles()].sort(
        (a, b) => b.stats.totalScore - a.stats.totalScore
      );
      sortedProfiles.forEach((p, idx) => {
        const emoji = AVATAR_MAP[p.avatarId].emoji;
        const row = document.createElement('div');
        row.className = 'rank-row';
        row.innerHTML = `
          <span>${idx + 1}. ${emoji} ${this.escapeHtml(p.name)}</span>
          <strong>${this.escapeHtml(t('podium.pts', { pts: p.stats.totalScore }))} (🥇${p.stats.goldMedals})</strong>
        `;
        this.el.podiumCupTable.appendChild(row);
      });
    }

    const showApres = this.activeGameMode === 'tournament' && this.apresSkiEnabled;
    this.el.btnPodiumApres.hidden = !showApres;

    if (this.activeGameMode === 'tournament' && this.currentStageIdx + 1 < this.stageQueue.length) {
      const nextSt = this.stageQueue[this.currentStageIdx + 1];
      this.el.btnPodiumPrimary.hidden = false;
      this.el.btnPodiumPrimary.textContent = t('podium.btnNextStage', { slope: getSlopeText(nextSt.slope.id).name });
    } else {
      const nextSlope = getNextSlope(stage.slope.id);
      this.el.btnPodiumPrimary.hidden = !nextSlope;
      if (nextSlope) {
        this.el.btnPodiumPrimary.textContent = t('podium.btnNextSlope', {
          slope: getSlopeText(nextSlope.slope.id).name,
        });
      }
    }
  }

  private finalizeStageAndShowPodium(): void {
    const stage = this.stageQueue[this.currentStageIdx];
    if (!stage) return;

    const allStageRuns: RunResult[] = [
      ...this.stageHumanResults,
      ...this.stageAiRuns.map((a) => ({ ...a.run })),
    ].sort((a, b) => a.finalTime - b.finalTime);

    const pointTable = [25, 18, 15, 12, 10, 8, 6, 4, 3, 2];

    allStageRuns.forEach((res, idx) => {
      const rank = idx + 1;
      const pts = (pointTable[idx] ?? 2) + res.gatePoints;
      res.pointsEarned = pts;

      if (this.tournamentTotals[res.playerId]) {
        this.tournamentTotals[res.playerId].points += pts;
      }
      if (this.tournamentStats[res.playerId]) {
        this.tournamentStats[res.playerId].points += pts;
      }

      if (!res.isAi) {
        this.profileStore.recordRaceScore(res.playerId, stage.slope.id, res.finalTime, pts, rank);
      }
    });

    const isFinalTournamentStage =
      this.activeGameMode === 'tournament' && this.currentStageIdx === this.stageQueue.length - 1;

    const tourneyStandings = Object.values(this.tournamentTotals).sort((a, b) => b.points - a.points);
    if (isFinalTournamentStage && tourneyStandings[0] && !tourneyStandings[0].participant.isAi) {
      this.profileStore.recordTournamentWin(tourneyStandings[0].participant.id);
    }

    this.lastPodiumAllStageRuns = allStageRuns;
    this.lastPodiumTourneyStandings = tourneyStandings;
    this.lastPodiumIsFinal = isFinalTournamentStage;
    this.renderPodiumScreen();
    this.showScreen('podium');
  }

  // =========================================================================
  // Après-Ski & Jagertee-Trinkspiel
  // =========================================================================
  private formatMugCounter(): string {
    return this.apresMugsToasted === 1
      ? t('apres.mugSingle')
      : t('apres.mugPlural', { count: this.apresMugsToasted });
  }

  private renderApresPitstopTexts(): void {
    const fallenHuman = this.apresPitstopHuman;
    if (!fallenHuman) return;
    const drink = getDrinkMeta(fallenHuman.tier);
    const av = AVATAR_MAP[fallenHuman.avatarId];

    this.el.apresMugCounter.textContent = this.formatMugCounter();

    if (this.apresPitstopReason === 'missed-arena') {
      const res = this.lastFinishResult;
      const ptsStr = res ? (res.gatePoints >= 0 ? `+${res.gatePoints}` : String(res.gatePoints)) : '0';
      const timeStr = res ? formatTime(res.finalTime) : '00:00.00';
      this.el.apresKicker.textContent = t('apres.missedArenaKicker');
      this.el.apresTitle.textContent = t('apres.missedArenaTitle', {
        emoji: av.emoji,
        name: fallenHuman.name,
      });
      this.el.apresPitstopHeading.textContent = t('apres.missedArenaHeading', {
        drinkEmoji: drink.emoji,
        drinkLabel: drink.label,
      });
      this.el.apresPitstopText.textContent = t('apres.missedArenaText', {
        name: fallenHuman.name,
        time: timeStr,
        pts: ptsStr,
      });
      this.el.btnPitstopReturn.textContent = t('apres.pitstopMissedArenaReturnBtn');
    } else if (this.apresPitstopReason === 'off-piste') {
      const reason = this.lastOffPisteInfo?.reason ?? 'cliff-curve';
      this.el.apresKicker.textContent = t('apres.offPisteKicker');
      this.el.apresTitle.textContent = t('apres.offPisteTitle', {
        emoji: av.emoji,
        name: fallenHuman.name,
      });
      this.el.apresPitstopHeading.textContent = t('apres.offPisteHeading', {
        drinkEmoji: drink.emoji,
        drinkLabel: drink.label,
      });
      this.el.apresPitstopText.textContent = t(
        reason === 'cliff-curve' ? 'apres.offPisteTextCliff' : 'apres.offPisteTextDeep',
        { name: fallenHuman.name }
      );
      this.el.btnPitstopReturn.textContent = t('apres.pitstopOffPisteReturnBtn');
    } else {
      this.el.apresKicker.textContent = t('apres.pitstopKicker');
      this.el.apresTitle.textContent = t('apres.pitstopTitle', { emoji: av.emoji, name: fallenHuman.name });
      this.el.apresPitstopHeading.textContent = t('apres.pitstopHeading', {
        drinkEmoji: drink.emoji,
        drinkLabel: drink.label,
      });
      this.el.apresPitstopText.textContent = t('apres.pitstopText', { name: fallenHuman.name });
      this.el.btnPitstopReturn.textContent = t('apres.pitstopReturnBtn');
    }
  }

  private openApresSkiPitstop(
    fallenHuman: RaceParticipant,
    reason: 'lift-fall' | 'off-piste' | 'missed-arena' = 'lift-fall'
  ): void {
    this.apresMode = 'pitstop';
    this.apresPitstopReason = reason;
    this.apresPitstopHuman = fallenHuman;
    this.renderApresPitstopTexts();

    this.el.apresPitstopPanel.hidden = false;
    this.el.apresPartyPanel.hidden = true;

    this.engine.startApresSkiScene(
      [fallenHuman],
      'pitstop',
      reason === 'off-piste' || reason === 'missed-arena'
    );
    this.sound.playApresFanfare();
    this.showScreen('apres-ski');
  }

  private openApresSkiParty(): void {
    this.apresMode = 'party';
    this.apresActiveTab = 'tally';
    this.apresPitstopHuman = null;
    this.apresWheelRevealed = false;

    const statsList = this.humanParticipants.map(
      (h) =>
        this.tournamentStats[h.id] ?? {
          participant: h,
          points: 0,
          totalGatesHit: 0,
          totalGatesPossible: 0,
          totalCrashes: 0,
          bestSpeedKmh: 0,
          liftFalls: 0,
          offPisteFalls: 0,
          drinksTaken: 0,
        }
    );

    this.apresStatsSnapshot = statsList;
    this.apresWheelDeck = buildApresWheelDeck(statsList);
    this.apresWheelIdx = 0;

    this.el.apresKicker.textContent = t('apres.partyKicker');
    this.el.apresTitle.textContent = t('apres.partyTitle');
    this.el.apresMugCounter.textContent = this.formatMugCounter();

    this.el.apresPitstopPanel.hidden = true;
    this.el.apresPartyPanel.hidden = false;

    this.renderApresVerdicts(statsList);
    this.renderApresPartyView();

    this.engine.startApresSkiScene(this.humanParticipants, 'party');
    this.sound.playApresFanfare();
    this.showScreen('apres-ski');
  }

  private renderApresVerdicts(statsList: TournamentPlayerStats[]): void {
    const verdicts = computeApresSkiVerdicts(statsList, this.apresIntensity);
    const vText = getPack().apresVerdicts;
    this.el.apresVerdictsGrid.innerHTML = '';

    verdicts.forEach((v) => {
      const av = AVATAR_MAP[v.avatarId];
      const actionLine =
        v.sipsToDrink > 0 && v.sipsToGive > 0
          ? formatTemplate(vText.drinkAndGive, { drink: v.sipsToDrink, give: v.sipsToGive })
          : v.sipsToGive > 0
            ? formatTemplate(vText.giveSips, { give: v.sipsToGive })
            : v.sipsToDrink === 1
              ? vText.drinkOne
              : formatTemplate(vText.drinkMany, { drink: v.sipsToDrink });

      const card = document.createElement('div');
      card.className = 'verdict-card';
      card.innerHTML = `
        <div class="verdict-head">
          <span class="verdict-player">${av.emoji} ${this.escapeHtml(v.name)}</span>
          <span class="verdict-drink-badge ${v.isKids ? 'kids' : ''}">${v.drinkEmoji} ${this.escapeHtml(v.drinkLabel)}</span>
        </div>
        <strong style="color:#fde047; font-size:0.92rem">${this.escapeHtml(actionLine)}</strong>
        <div class="verdict-reasons">${v.reasons.map((r) => `• ${this.escapeHtml(r)}`).join('<br>')}</div>
      `;
      this.el.apresVerdictsGrid.appendChild(card);
    });
  }

  private renderApresPartyView(): void {
    const isTally = this.apresActiveTab === 'tally';
    this.el.tabApresTally.classList.toggle('active', isTally);
    this.el.tabApresWheel.classList.toggle('active', !isTally);
    this.el.apresTallyView.hidden = !isTally;
    this.el.apresWheelView.hidden = isTally;
  }

  private spinApresWheel(): void {
    if (this.apresWheelSpinning || this.apresWheelDeck.length === 0) return;
    this.apresWheelSpinning = true;
    this.el.btnApresSpin.disabled = true;

    let ticks = 0;
    const totalTicks = 12;
    const targetIdx = Math.floor(Math.random() * this.apresWheelDeck.length);

    const step = () => {
      ticks++;
      this.apresWheelIdx = (this.apresWheelIdx + 1) % this.apresWheelDeck.length;
      const cur =
        ticks >= totalTicks
          ? this.apresWheelDeck[targetIdx]
          : this.apresWheelDeck[this.apresWheelIdx];

      this.el.apresWheelBadge.textContent = ticks >= totalTicks ? cur.badge : t('apres.wheelSpinning');
      this.el.apresWheelTitle.textContent = cur.title;
      this.el.apresWheelBody.textContent = ticks >= totalTicks ? cur.body : '...';
      this.sound.playWheelTick();

      if (ticks < totalTicks) {
        window.setTimeout(step, 70 + ticks * 14);
      } else {
        this.apresWheelIdx = targetIdx;
        this.apresWheelRevealed = true;
        this.apresWheelSpinning = false;
        this.el.btnApresSpin.disabled = false;
        this.sound.playCheersClink();
      }
    };

    step();
  }

  private recordApresCheers(specificPlayerId?: string): void {
    this.apresMugsToasted += 1;
    this.el.apresMugCounter.textContent = this.formatMugCounter();
    if (specificPlayerId && this.tournamentStats[specificPlayerId]) {
      this.tournamentStats[specificPlayerId].drinksTaken += 1;
    } else {
      Object.values(this.tournamentStats).forEach((s) => {
        s.drinksTaken += 1;
      });
    }
    this.sound.playCheersClink();
    this.engine.triggerApresCheers();
  }

  private togglePause(pause: boolean): void {
    if (pause && this.offPisteOverlayVisible) return;
    this.paused = pause;
    this.engine.setPaused(pause);
    this.el.btnPauseApres.hidden = !(this.activeGameMode === 'tournament' && this.apresSkiEnabled);
    this.el.modalPause.hidden = !pause;
  }

  private openCalibration(): void {
    this.calOpen = true;
    this.el.modalCal.hidden = false;
    this.syncCalibrationModalInputs();
    this.syncBoardStatusUI();
  }

  private closeCalibration(): void {
    this.calOpen = false;
    this.el.modalCal.hidden = true;
    this.el.chkSimActive.checked = false;
    this.board.setSimulation(false, 0, 0);
  }

  private syncCalibrationModalInputs(): void {
    const c = this.board.getCalibration();
    this.el.rangeMaxDeg.value = String(c.maxRollDeg);
    this.el.valMaxDeg.textContent = `${c.maxRollDeg}°`;
    this.el.rangeDeadzone.value = String(c.deadzoneDeg);
    this.el.valDeadzone.textContent = `${c.deadzoneDeg}°`;
    const smPct = Math.round(c.smoothing * 100);
    this.el.rangeSmoothing.value = String(smPct);
    this.el.valSmoothing.textContent = `${smPct}%`;
    this.el.chkInvertRoll.checked = c.invertRoll;
    this.el.chkSwapAxes.checked = c.swapAxes;
    this.el.chkUsePitch.checked = c.usePitch;
    this.el.chkInvertPitch.checked = c.invertPitch;
  }

  private syncBoardStatusUI(): void {
    const { status, message } = this.board.getStatus();
    const supported = this.board.isSerialSupported();

    this.el.boardDot.className = 'status-dot';
    if (status === 'connected') {
      this.el.boardDot.classList.add('dot-ok');
      this.el.boardLabel.textContent = t('board.statusEspConnected');
    } else if (status === 'connecting') {
      this.el.boardDot.classList.add('dot-warn');
      this.el.boardLabel.textContent = t('board.statusConnecting');
    } else if (status === 'error') {
      this.el.boardDot.classList.add('dot-err');
      this.el.boardLabel.textContent = t('board.statusUsbError');
    } else {
      this.el.boardDot.classList.add('dot-neutral');
      this.el.boardLabel.textContent = t('board.statusDefault');
    }

    this.el.calStatus.textContent = message;
    if (!supported) {
      this.el.calNote.textContent = t('cal.noteUnsupported');
      this.el.btnEspConnect.disabled = true;
    } else if (status === 'connected') {
      this.el.calNote.textContent = t('cal.noteConnected');
      this.el.btnEspConnect.hidden = true;
      this.el.btnEspDisconnect.hidden = false;
    } else {
      this.el.calNote.textContent = t('cal.noteDisconnected');
      this.el.btnEspConnect.disabled = false;
      this.el.btnEspConnect.hidden = false;
      this.el.btnEspDisconnect.hidden = true;
    }
  }

  private uiLoop = (nowMs: number): void => {
    this.uiRaf = requestAnimationFrame(this.uiLoop);
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastUiMs) / 1000));
    this.lastUiMs = nowMs;

    const snap = this.board.sample(dt);

    if (this.screen === 'racing' || this.screen === 'countdown') {
      const pct = 50 + snap.steer * 46;
      this.el.hudTiltMarker.style.left = `${pct}%`;
      if (snap.pitch > 0.2) {
        this.el.hudPitchBadge.textContent = t('hud.pitchTuck');
      } else if (snap.pitch < -0.2) {
        this.el.hudPitchBadge.textContent = t('hud.pitchBrake');
      } else {
        this.el.hudPitchBadge.textContent = t('hud.pitchCarve');
      }
    }

    if (this.screen === 'lift' && !this.calOpen) {
      const pct = 50 + snap.steer * 46;
      this.el.liftTiltMarker.style.left = `${pct}%`;

      if (this.board.consumeButtonEdge()) {
        this.launchActiveHumanRace();
        return;
      }

      if (!this.liftHasFallen) {
        if (!this.liftHoldPaused) {
          const holdProgress = this.board.updateCenterHold(dt, snap.steer);
          this.el.liftAutoFill.style.width = `${Math.round(holdProgress * 100)}%`;

          if (holdProgress > 0.05) {
            this.el.liftStatusText.textContent = t('lift.holdCountdown', {
              sec: (2 - holdProgress * 2).toFixed(1),
            });
          } else {
            this.el.liftStatusText.innerHTML = t('lift.statusHtml');
          }

          if (holdProgress >= 1.0) {
            this.launchActiveHumanRace();
            return;
          }
        } else {
          this.el.liftAutoFill.style.width = '0%';
          this.el.liftStatusText.textContent = t('lift.holdPausedText');
        }
      }
    }

    if (this.calOpen) {
      const visDeg = Math.max(-25, Math.min(25, snap.source === 'keyboard' ? snap.steer * 14 : snap.filteredRollDeg));
      this.el.calPlank.style.transform = `rotate(${visDeg.toFixed(1)}deg)`;
      this.el.calRollReadout.textContent = `${snap.filteredRollDeg.toFixed(1)}°`;
      this.el.calPitchReadout.textContent = `${snap.filteredPitchDeg.toFixed(1)}°`;
      this.el.calSteerReadout.textContent = `${Math.round(snap.steer * 100)}%`;
    }
  };

  private openDonateModal(): void {
    this.donateOpen = true;
    this.el.donateFeedback.hidden = true;
    this.renderDonateModal();
    this.el.modalDonate.hidden = false;
  }

  private closeDonateModal(): void {
    this.sound.playClick();
    this.donateOpen = false;
    this.el.modalDonate.hidden = true;
  }

  private renderDonateModal(): void {
    this.el.donateTiersGrid.innerHTML = '';
    for (const tier of DONATE_TIERS) {
      const tierText = getDonateTierText(tier.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `donate-tier-btn${tier.id === this.selectedDonateTierId ? ' selected' : ''}`;
      btn.dataset.tierId = tier.id;

      const emoji = document.createElement('span');
      emoji.className = 'donate-tier-emoji';
      emoji.textContent = tier.emoji;

      const label = document.createElement('span');
      label.className = 'donate-tier-label';
      label.textContent = tierText.label;

      const price = document.createElement('span');
      price.className = 'donate-tier-price';
      price.textContent = tier.priceHint;

      const tagline = document.createElement('span');
      tagline.className = 'donate-tier-tagline';
      tagline.textContent = tierText.tagline;

      btn.append(emoji, label, price, tagline);
      btn.addEventListener('click', () => {
        this.selectedDonateTierId = tier.id;
        this.sound.playClick();
        this.renderDonateModal();
      });
      this.el.donateTiersGrid.appendChild(btn);
    }

    const activeTier = DONATE_TIERS.find((item) => item.id === this.selectedDonateTierId) ?? DONATE_TIERS[1];
    const activeTierText = getDonateTierText(activeTier.id);
    this.el.btnDonateSubmit.textContent = t('donate.submitBtn', {
      emoji: activeTier.emoji,
      label: activeTierText.label,
      price: activeTier.priceHint,
    });

    const checkoutUrl = buildDonateCheckoutUrl(activeTier);
    if (checkoutUrl) {
      this.el.donateConfigHint.textContent = t('donate.hintExternal', {
        provider: DONATE_CONFIG.providerLabel,
      });
    } else {
      this.el.donateConfigHint.replaceChildren(
        document.createTextNode(t('donate.hintLocalPrefix')),
        Object.assign(document.createElement('code'), { textContent: 'src/data/donateConfig.ts' }),
        document.createTextNode(t('donate.hintLocalSuffix'))
      );
    }
  }

  private renderDonateFeedback(external: boolean): void {
    const activeTier = DONATE_TIERS.find((item) => item.id === this.selectedDonateTierId) ?? DONATE_TIERS[1];
    const activeTierText = getDonateTierText(activeTier.id);
    this.el.donateFeedback.hidden = false;
    if (external) {
      this.el.donateFeedback.textContent = t('donate.feedbackExternal', {
        quip: activeTierText.cheersQuip,
      });
    } else {
      const countText =
        this.virtualJagerteesBought === 1
          ? t('donate.countSingle')
          : t('donate.countPlural', { count: this.virtualJagerteesBought });
      this.el.donateFeedback.textContent = t('donate.feedbackLocal', {
        quip: activeTierText.cheersQuip,
        countText,
      });
    }
  }

  private handleDonateSubmit(): void {
    this.sound.playCheersClink();
    this.virtualJagerteesBought += 1;

    if (this.screen === 'apres-ski') {
      this.engine.triggerApresCheers();
    }

    const activeTier = DONATE_TIERS.find((item) => item.id === this.selectedDonateTierId) ?? DONATE_TIERS[1];
    const checkoutUrl = buildDonateCheckoutUrl(activeTier);
    if (/^https?:\/\//i.test(checkoutUrl)) {
      window.open(checkoutUrl, '_blank', 'noopener,noreferrer');
      this.donateFeedbackExternal = true;
    } else {
      this.donateFeedbackExternal = false;
    }
    this.renderDonateFeedback(this.donateFeedbackExternal);
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.uiRaf);
    this.sound.setApresSkiMusicActive(false);
    this.sound.setFinishCrowdActive(false);
    this.avatarPreview.dispose();
  }
}
