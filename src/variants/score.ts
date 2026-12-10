// Score readers without the variant registry. The family classes read their scores here too, so each
// FEN format is read in one place.
import type { VariantKey } from './types';

export type ScoreReader = (fen: string, playerIndex: string) => number;

export const othello: ScoreReader = (fen, playerIndex) => {
  const boardPart = fen.split(' ')[0].split('[')[0];
  return boardPart.split(playerIndex === 'p1' ? 'P' : 'p').length - 1;
};

export const go: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 3 : 4] / 10.0;

export const oware: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 1 : 2];

export const togyzkumalak: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 1 : 2];

export const abalone: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 1 : 2];

export const backgammon: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 4 : 5];

export const entropy: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 2 : 3];

export const pente: ScoreReader = (fen, playerIndex) => +fen.split(' ')[playerIndex === 'p1' ? 4 : 5];

const checksGiven = (checksToWin: number): ScoreReader => (fen, playerIndex) => {
  const fields = fen.split(' ');
  const given = fields.find(field => /^\+\d\+\d$/.test(field));
  if (given) return +given[playerIndex === 'p1' ? 1 : 3];
  const remaining = fields.find(field => /^\d\+\d$/.test(field));
  if (remaining) return checksToWin - +remaining[playerIndex === 'p1' ? 0 : 2];
  return 0;
};

export const threeCheck: ScoreReader = checksGiven(3);

export const fiveCheck: ScoreReader = checksGiven(5);

const readers: Partial<Record<`${VariantKey}`, ScoreReader>> = {
  entropy,
  fiveCheck,
  threeCheck,
  flipello: othello,
  flipello10: othello,
  antiflipello: othello,
  octagonflipello: othello,
  go9x9: go,
  go13x13: go,
  go19x19: go,
  oware,
  togyzkumalak,
  bestemshe: togyzkumalak,
  mangala: togyzkumalak,
  abalone,
  grandabalone: abalone,
  backgammon,
  hyper: backgammon,
  nackgammon: backgammon,
  pente,
};

export function getScoreFromFen(variantKey: string, fen: string, playerIndex: string): number | undefined {
  return readers[variantKey as `${VariantKey}`]?.(fen, playerIndex);
}
