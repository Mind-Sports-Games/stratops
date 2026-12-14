import { Result } from '@badrap/result';
import type { Context, PositionError } from '../../chess';
import type { Setup } from '../../setup';
import type { Outcome, PlayerIndex } from '../../types';
import * as score from '../score';
import { ExtendedMoveInfo, GameFamilyKey, NotationStyle, VariantKey } from '../types';
import { Variant } from '../Variant';

export abstract class GameFamily extends Variant {
  static override family: GameFamilyKey = GameFamilyKey.mangala;

  // Pits are numbered 1 to 6 from each player's own first pit, in the order they sow: a1 to f1 for p1,
  // f2 to a2 for p2. A Lift is the pit and M (it ends in the store); a Move is the pit then where the
  // last stone lands, with x if that captures.
  static override computeMoveNotation(move: ExtendedMoveInfo): string {
    const [orig, dest] = move.uci.match(/[a-z][1-2]/g) as string[];
    if (move.uci.startsWith('^')) return `${this.pitNumber(orig)}M`;
    const capture = this.capturesOnLanding(move.prevFen, orig, dest) ? 'x' : '';
    return `${this.pitNumber(orig)}${this.pitNumber(dest)}${capture}`;
  }

  private static pitNumber(pit: string): number {
    const fileIndex = pit.charCodeAt(0) - 'a'.charCodeAt(0);
    return pit[1] === '1' ? fileIndex + 1 : this.width - fileIndex;
  }

  private static capturesOnLanding(prevFen: string, orig: string, dest: string): boolean {
    const stones = this.stonesByPit(prevFen);
    const player = orig[1];
    const files = [...Array(this.width).keys()].map(i => String.fromCharCode('a'.charCodeAt(0) + i));
    const ownPits = files.map(file => `${file}${player}`);
    const opponentPits = files.map(file => `${file}${player === '1' ? '2' : '1'}`);
    const sowingOrder = [
      ...(player === '1' ? ownPits : ownPits.reverse()),
      'store',
      ...(player === '1' ? opponentPits.reverse() : opponentPits),
    ];

    const taken = stones.get(orig) ?? 0;
    stones.set(orig, 0);
    const start = sowingOrder.indexOf(orig) + (taken === 1 ? 1 : 0);
    for (let i = 0; i < taken; i++) {
      const place = sowingOrder[(start + i) % sowingOrder.length];
      if (place !== 'store') stones.set(place, (stones.get(place) ?? 0) + 1);
    }

    const landed = stones.get(dest) ?? 0;
    if (dest[1] !== player) return landed % 2 === 0;
    const opposite = `${dest[0]}${dest[1] === '1' ? '2' : '1'}`;
    return landed === 1 && (stones.get(opposite) ?? 0) > 0;
  }

  // the board field lists rank 2 then rank 1, each from file a; a bare number is that many empty pits
  private static stonesByPit(fen: string): Map<string, number> {
    const stones = new Map<string, number>();
    fen.split(' ')[0].split('/').forEach((row, rowIndex) => {
      const rank = rowIndex === 0 ? '2' : '1';
      let fileIndex = 0;
      for (const token of row.split(',').filter(t => t !== '')) {
        const pit = token.match(/^(\d+)[a-zA-Z]$/);
        if (pit) stones.set(`${String.fromCharCode('a'.charCodeAt(0) + fileIndex++)}${rank}`, +pit[1]);
        else fileIndex += +token;
      }
    });
    return stones;
  }

  static override fromSetup(setup: Setup): Result<GameFamily, PositionError> {
    return super.fromSetup(setup) as Result<GameFamily, PositionError>;
  }

  static override getNotationStyle(): NotationStyle {
    return NotationStyle.man;
  }

  static override getScoreFromFen(fen: string, playerIndex: string): number {
    return score.togyzkumalak(fen, playerIndex);
  }

  static override getVariantKeys(): VariantKey[] {
    return [
      VariantKey.mangala,
    ];
  }

  override hasInsufficientMaterial(_playerIndex: PlayerIndex): boolean {
    return false;
  }

  override outcome(ctx?: Context): Outcome | undefined {
    return this.variantOutcome(ctx);
  }
}
