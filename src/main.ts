import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { BoardController } from './input/BoardController';
import { SkiEngine } from './scene/SkiEngine';
import { UIManager } from './ui/UIManager';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const board = new BoardController();
const sound = new SoundEngine();

let ui: UIManager | null = null;

const engine = new SkiEngine(canvas, board, sound, {
  onHudUpdate: (stats) => {
    ui?.handleHudUpdate(stats);
  },
  onEvent: (event) => {
    ui?.handleEngineEvent(event);
  },
});

ui = new UIManager(engine, board, sound);

Object.assign(window, { __skiEngine: engine, __skiBoard: board });
