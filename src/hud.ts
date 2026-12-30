import Phaser from 'phaser';
import { HEIGHT, WIDTH } from './config';
import { Gunner } from './core';
import { HitRateMonitor } from './hitrate';
import { signOut } from './login';
import { Sound } from './sound';
import { ATLAS } from './textures';
import { Wallet } from './wallet';

const PANEL_X = 122;
const PANEL_Y = HEIGHT - 104;
const FONT = { fontFamily: 'system-ui, sans-serif', fontStyle: 'bold' };
const DIM = 0.35;
const COINS = '#fff3cf';
const FLASH_TIME = 0.9; // seconds

const format = (n: number) => n.toLocaleString('en-US');

export interface HudActions {
  trigger(pointer: Phaser.Input.Pointer): void;
  betChanged(): void;
  leaders(): void;
  shop(): void;
}

/** Balance and shot counters, bet selector (bottom-left), fire button and AUTO / LOCK toggles (bottom-right). */
export class Hud {
  private readonly balance: Phaser.GameObjects.Text;
  private readonly shots: Phaser.GameObjects.Text;
  private readonly bet: Phaser.GameObjects.Text;
  private readonly up: Phaser.GameObjects.Image;
  private readonly down: Phaser.GameObjects.Image;
  private readonly fire: Phaser.GameObjects.Image;
  private readonly warning: Phaser.GameObjects.Image;
  private readonly auto: Phaser.GameObjects.Image;
  private readonly lock: Phaser.GameObjects.Image;
  private readonly name: Phaser.GameObjects.Text;
  private readonly offline: Phaser.GameObjects.Text;
  private readonly claim: Phaser.GameObjects.Image;
  private readonly claimLabel: Phaser.GameObjects.Text;
  private readonly speakers: Record<'effects' | 'music', Phaser.GameObjects.Image>;
  private debug?: Phaser.GameObjects.Text;
  private pulse = 0;
  private flash = 0;
  private corrections = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly wallet: Wallet,
    private readonly gunner: Gunner,
    private readonly sound: Sound,
    actions: HudActions,
    private readonly hitRate?: HitRateMonitor,
  ) {
    scene.add.graphics().setDepth(60)
      .fillStyle(0x03142b, 0.6).fillRoundedRect(20, 20, 250, 60, 30).fillRoundedRect(WIDTH - 270, 20, 250, 60, 30)
      .lineStyle(2, 0x7fd0f2, 0.45).strokeRoundedRect(20, 20, 250, 60, 30).strokeRoundedRect(WIDTH - 270, 20, 250, 60, 30);
    scene.add.image(52, 50, ATLAS, 'coin').setDepth(61);
    this.label(WIDTH - 248, 50, 'SHOTS', 20, '#8fc9e6').setOrigin(0, 0.5);
    this.balance = this.label(250, 50, '', 32, COINS).setOrigin(1, 0.5);
    this.shots = this.label(WIDTH - 42, 50, '', 28, '#e8faff').setOrigin(1, 0.5);

    this.name = this.label(WIDTH / 2, 38, wallet.username, 18, '#e8faff').setScale(Math.min(1, 14 / wallet.username.length));
    this.label(WIDTH / 2, 64, 'Log out', 18, '#8fc9e6').setPadding(24, 10).setInteractive({ useHandCursor: true })
      .once('pointerdown', () => {
        gunner.auto = false;
        void Promise.race([wallet.settle(), new Promise((r) => setTimeout(r, 4000))]).then(signOut);
      });
    scene.add.graphics().setDepth(60).fillStyle(0x03142b, 0.6).fillRoundedRect(WIDTH - 270, 96, 121, 52, 16).fillRoundedRect(WIDTH - 141, 96, 121, 52, 16)
      .lineStyle(2, 0x7fd0f2, 0.45).strokeRoundedRect(WIDTH - 270, 96, 121, 52, 16).strokeRoundedRect(WIDTH - 141, 96, 121, 52, 16);
    const link = (x: number, text: string, onDown: () => void) => {
      this.label(x, 122, text, 24, '#ffd45e');
      scene.add.zone(x, 122, 121, 60).setDepth(63).setInteractive({ useHandCursor: true }).on('pointerdown', onDown);
    };
    link(WIDTH - 209.5, 'Ranks', actions.leaders);
    link(WIDTH - 80.5, 'Shop', actions.shop);
    this.offline = this.label(WIDTH / 2, 180, 'Reconnecting…', 28, '#ffd45e').setVisible(false);

    this.speakers = {
      effects: this.button(WIDTH / 2 - 42, 122, 'effectsOn', () => sound.toggle('effects')),
      music: this.button(WIDTH / 2 + 42, 122, 'musicOn', () => sound.toggle('music')),
    };

    // Below the balance. Hidden buttons take no taps, so the water behind stays playable.
    this.claim = this.button(145, 122, 'claim', () => { if (wallet.canClaim) void wallet.claimDaily(); }).setVisible(false);
    this.claimLabel = this.label(145, 122, 'Get coins', 26, '#06203f').setDepth(63).setVisible(false);

    // The panel is interactive only so that taps on it don't fire the cannon.
    scene.add.image(PANEL_X, PANEL_Y, ATLAS, 'panel').setDepth(60).setInteractive();
    this.warning = scene.add.image(PANEL_X, PANEL_Y, ATLAS, 'panelWarning').setDepth(61).setAlpha(0);
    this.label(PANEL_X - 48, PANEL_Y - 48, 'COST\nPER SHOT', 17, '#8fc9e6').setAlign('center');
    this.bet = this.label(PANEL_X - 48, PANEL_Y + 18, '', 58, '#ffd45e');

    const arrow = (dy: number, by: 1 | -1) =>
      this.button(PANEL_X + 52, PANEL_Y + dy, 'arrow', () => {
        wallet.stepBet(by);
        actions.betChanged();
      });
    this.up = arrow(-41, 1);
    this.down = arrow(41, -1).setFlipY(true);
    this.fire = this.button(WIDTH - 100, HEIGHT - 100, 'fire', actions.trigger);

    const toggle = (x: number, text: string, onDown: () => void) => {
      const image = this.button(x, HEIGHT - 226, 'toggleOff', onDown);
      this.label(x, HEIGHT - 226, text, 22, '#e8faff').setDepth(63);
      return image;
    };
    this.auto = toggle(WIDTH - 150, 'AUTO', () => { gunner.auto = !gunner.auto; });
    this.lock = toggle(WIDTH - 52, 'LOCK', () => { gunner.lock = !gunner.lock; });
    if (hitRate) this.debug = this.label(24, 164, '', 20, '#c8ffd8').setOrigin(0, 0).setAlign('left');
    this.update(0);
  }

  private label(x: number, y: number, text: string, size: number, color: string): Phaser.GameObjects.Text {
    return this.scene.add.text(x, y, text, { ...FONT, fontSize: `${size}px`, color }).setOrigin(0.5).setDepth(62);
  }

  private button(x: number, y: number, frame: string, onDown: (pointer: Phaser.Input.Pointer) => void): Phaser.GameObjects.Image {
    return this.scene.add.image(x, y, ATLAS, frame).setDepth(62).setInteractive({ useHandCursor: true }).on('pointerdown', onDown);
  }

  /** Null for the standard colour. */
  setNameColour(colour: string | null): void {
    this.name.setColor(colour ?? '#e8faff');
  }

  update(dt: number): void {
    const { wallet } = this;
    if (this.hitRate) this.debug?.setText(this.hitRate.summary());
    // setText() is a no-op when the string is unchanged.
    this.balance.setText(format(wallet.balance));
    // Flash when the server's balance replaced the one on screen.
    if (wallet.corrections !== this.corrections) {
      this.corrections = wallet.corrections;
      this.flash = FLASH_TIME;
    }
    this.flash = Math.max(0, this.flash - dt);
    this.balance.setColor(Math.ceil(this.flash / 0.15) % 2 ? '#ff5a4a' : COINS);
    this.shots.setText(format(wallet.shotsFired));
    this.bet.setText(String(wallet.bet));
    this.up.setAlpha(wallet.canStep(1) ? 1 : DIM);
    this.down.setAlpha(wallet.canStep(-1) ? 1 : DIM);
    this.auto.setFrame(this.gunner.auto ? 'toggleOn' : 'toggleOff');
    this.lock.setFrame(this.gunner.lock ? 'toggleOn' : 'toggleOff');
    this.fire.setAlpha(wallet.canFire ? 1 : DIM);
    for (const what of ['effects', 'music'] as const) this.speakers[what].setFrame(what + (this.sound.isOn(what) ? 'On' : 'Off'));
    this.offline.setVisible(!wallet.online);
    this.claim.setVisible(wallet.canClaim);
    this.claimLabel.setVisible(wallet.canClaim);

    this.pulse = wallet.canAfford ? 0 : this.pulse + dt;
    this.warning.setAlpha(wallet.canAfford ? 0 : 0.55 - 0.45 * Math.cos(this.pulse * Math.PI * 2 * 1.4));
  }
}
