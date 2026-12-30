import Phaser from 'phaser';
import { HEIGHT, WIDTH } from '../config';
import { css, Seat, SEATS } from './seat';

const FONT = { fontFamily: 'system-ui, sans-serif', fontStyle: 'bold' };
// Above the player's controls, below the water the fish swim in.
const LEFT = 16;
const TOP = HEIGHT - 402;
const W = 262;
const ROW = 25;
const HEAD = 30;
const FOOT = 48;

const FEED_LINES = 4;
const FEED_TIME = 7; // seconds
const FEED_FADE = 1;

/** Everyone at the table with their coins, and how many players are really online. */
export class SeatPanel {
  private readonly rows: { name: Phaser.GameObjects.Text; balance: Phaser.GameObjects.Text }[];
  private readonly taken: Phaser.GameObjects.Text;
  private readonly note: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, room: string) {
    const h = HEAD + ROW * SEATS + FOOT;
    scene.add.graphics().setDepth(60).fillStyle(0x03142b, 0.62).fillRoundedRect(LEFT, TOP, W, h, 16)
      .lineStyle(2, 0x7fd0f2, 0.35).strokeRoundedRect(LEFT, TOP, W, h, 16);
    const text = (x: number, y: number, size: number, color: string) =>
      scene.add.text(x, y, '', { ...FONT, fontSize: `${size}px`, color }).setOrigin(0, 0.5).setDepth(62);
    text(LEFT + 12, TOP + 17, 15, '#8fc9e6').setText(`Room ${room.length > 10 ? `${room.slice(0, 9)}…` : room}`);
    this.taken = text(LEFT + W - 12, TOP + 17, 15, '#8fc9e6').setOrigin(1, 0.5);
    this.rows = Array.from({ length: SEATS }, (_, i) => {
      const y = TOP + HEAD + ROW * (i + 0.5);
      return { name: text(LEFT + 12, y, 18, '#ffffff'), balance: text(LEFT + W - 12, y, 18, '#fff3cf').setOrigin(1, 0.5) };
    });
    text(LEFT + 12, TOP + h - 34, 15, '#b5dcf0').setText('Bots fill empty seats.');
    this.note = text(LEFT + 12, TOP + h - 14, 15, '#b5dcf0');
  }

  /** `seats` in seat order, undefined where empty. `online` counts real players everywhere, so it is worded apart from the seats. */
  show(seats: readonly (Seat | undefined)[], online: number | null): void {
    this.rows.forEach(({ name, balance }, i) => {
      const seat = seats[i];
      if (!seat) {
        balance.setText('');
        name.setText('Empty seat').setColor('#6f93a8').setScale(1);
        return;
      }
      // setText() is a no-op when the string is unchanged.
      balance.setText(seat.balance.toLocaleString('en-US'));
      name.setText(seat.name).setColor(css(seat.colour));
      name.setScale(Math.min(1, (W - 36 - balance.width) / name.width));
    });
    this.taken.setText(`${seats.filter((s) => s).length} of ${SEATS} seats`);
    this.note.setText(online === null ? '' : `Real players, all rooms: ${online.toLocaleString('en-US')}`);
  }
}

/** Captures, chat, and who came and went. The newest line is at the bottom. */
export class Feed {
  private readonly lines: { text: Phaser.GameObjects.Text; age: number }[];

  constructor(scene: Phaser.Scene) {
    this.lines = Array.from({ length: FEED_LINES }, () => ({
      text: scene.add.text(WIDTH - 16, 0, '', { ...FONT, fontSize: '18px', stroke: '#03142b', strokeThickness: 5 })
        .setOrigin(1, 0.5).setDepth(56),
      age: Infinity,
    }));
  }

  /** `colour` is the seat's the line is about. */
  add(line: string, colour: number): void {
    const oldest = this.lines.shift()!;
    oldest.text.setText(line).setColor(css(colour));
    oldest.age = 0;
    this.lines.push(oldest);
  }

  update(dt: number): void {
    this.lines.forEach((l, i) => {
      l.age += dt;
      l.text.setAlpha(Phaser.Math.Clamp((FEED_TIME - l.age) / FEED_FADE, 0, 1)).setY(TOP + 14 + i * 26);
    });
  }
}
