import { Result } from '@badrap/result';
import type { Context, PositionError } from '../../chess';
import type { Setup } from '../../setup';
import type { Outcome, PlayerIndex } from '../../types';
import * as score from '../score';
import { ExtendedMoveInfo, GameFamilyKey, NotationStyle, VariantKey } from '../types';
import { Variant } from '../Variant';

export abstract class GameFamily extends Variant {
  static override family: GameFamilyKey = GameFamilyKey.mangala;

  static override computeMoveNotation(move: ExtendedMoveInfo): string {
    const orig = (move.uci.match(/[a-z][1-2]/g) as string[])[0];
    const origLetter = orig[1] === '1'
      ? orig[0].toUpperCase()
      : String.fromCharCode(orig.charCodeAt(0) + (96 - orig.charCodeAt(0)) * 2 + this.width + 1);
    const gainedStones = this.getScoreFromFen(move.fen, 'p1')
      + this.getScoreFromFen(move.fen, 'p2')
      - this.getScoreFromFen(move.prevFen, 'p1')
      - this.getScoreFromFen(move.prevFen, 'p2');
    const scoreText = gainedStones <= 0 ? '' : ` + ${gainedStones}`;
    return `${origLetter}${scoreText}`;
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
