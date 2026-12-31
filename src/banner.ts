import Phaser from 'phaser';
import { WIDTH } from './config';
import multipliers from './multipliers.json';

const Y = 232;
const IN = 0.35, STAY = 3.2, OUT = 0.6; // seconds

/** Across the top of the water: "THE KRAKEN" when one swims in, and who took it when a bot does. Lets presses through. */
export class Banner extends Phaser.GameObjects.Container {
  private age = Infinity;
  private readonly arrival: Phaser.GameObjects.Text[];
  private readonly taken: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene) {
    super(scene, WIDTH / 2, Y);
    const strip = scene.add.graphics();
    strip.fillGradientStyle(0x03142b, 0x03142b, 0x03142b, 0x03142b, 0, 0.82, 0, 0.82).fillRect(-WIDTH / 2, -54, WIDTH / 2, 108);
    strip.fillGradientStyle(0x03142b, 0x03142b, 0x03142b, 0x03142b, 0.82, 0, 0.82, 0).fillRect(0, -54, WIDTH / 2, 108);
    const font = { fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', stroke: '#03142b' };
    const title = scene.add.text(0, -14, 'THE KRAKEN', { ...font, fontSize: '56px', color: '#ffffff', strokeThickness: 9 }).setOrigin(0.5);
    // The colours of its hologram, corner by corner.
    title.setTint(0x8ff5ff, 0xd9a8ff, 0xb6ffb0, 0xffb3d6);
    const line = scene.add.text(0, 32, `A rare catch: ${multipliers.kraken}x`, { ...font, fontSize: '26px', color: '#ffd45e', strokeThickness: 6 }).setOrigin(0.5);
    this.arrival = [title, line];
    this.taken = scene.add.text(0, 0, '', { ...font, fontSize: '40px', strokeThickness: 8 }).setOrigin(0.5);
    this.add([strip, title, line, this.taken]).setDepth(58).setVisible(false);
  }

  arrive(): void {
    this.show(false);
  }

  /** `colour` is the seat's. */
  caughtBy(name: string, colour: string): void {
    this.taken.setText(`${name} caught the Kraken`).setColor(colour).setScale(1);
    this.taken.setScale(Math.min(1, (WIDTH - 60) / this.taken.width));
    this.show(true);
  }

  private show(taken: boolean): void {
    for (const t of this.arrival) t.setVisible(!taken);
    this.taken.setVisible(taken);
    this.age = 0;
    this.setVisible(true);
    this.step(0);
  }

  step(dt: number): void {
    if (!this.visible) return;
    this.age += dt;
    const { age } = this;
    if (age >= IN + STAY + OUT) {
      this.setVisible(false);
      return;
    }
    const enter = Math.min(1, age / IN);
    this.setAlpha(Math.min(enter, (IN + STAY + OUT - age) / OUT)).setScale(1.25 - 0.25 * (1 - (1 - enter) ** 3));
  }
}
