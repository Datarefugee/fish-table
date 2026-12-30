import Phaser from 'phaser';
import { HEIGHT, WIDTH } from './config';
import { BootScene, GameScene } from './scene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: WIDTH,
  height: HEIGHT,
  backgroundColor: '#020b1c',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  render: { antialias: true, powerPreference: 'high-performance' },
  input: { activePointers: 3 },
  audio: { noAudio: true },
  disableContextMenu: true,
  banner: false,
  scene: [BootScene, GameScene],
});

// Console access while developing.
if (import.meta.env.DEV) Object.assign(window, { game });
