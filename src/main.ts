import Phaser from 'phaser';
import { setToken } from './api';
import { HEIGHT, WIDTH } from './config';
import { signIn } from './login';
import { joinRoom } from './seats/room';
import { HoloGearPipeline, HoloPipeline } from './holo';
import { BootScene, GameScene } from './scene';
import { Wallet } from './wallet';

// Phaser also listens for presses outside the canvas, and would press the game's buttons under an open dialog.
for (const dialog of document.querySelectorAll('dialog')) {
  for (const press of ['mousedown', 'touchstart']) dialog.addEventListener(press, (e) => e.stopPropagation(), { passive: true });
}

const wallet = new Wallet(await signIn(), () => {
  // The session expired or was ended elsewhere.
  setToken('');
  location.reload();
});

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: WIDTH,
  height: HEIGHT,
  backgroundColor: '#020b1c',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  render: { antialias: true, powerPreference: 'high-performance' },
  pipeline: { Holo: HoloPipeline, HoloGear: HoloGearPipeline } as never,
  input: { activePointers: 3 },
  audio: { noAudio: true },
  disableContextMenu: true,
  banner: false,
  scene: [new BootScene(), new GameScene(wallet, joinRoom())],
});

// Console access while developing.
if (import.meta.env.DEV) Object.assign(window, { game });
