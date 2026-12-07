import { expect, test } from '@jest/globals';
import { parseFen } from '../../fen';
import { parseUci } from '../../util';
import { variantClass } from '../util';

const Crazyhouse = variantClass('crazyhouse');

const playUcis = (fen: string, ucis: string[]) => {
  const pos = Crazyhouse.fromSetup(parseFen('crazyhouse')(fen).unwrap()).unwrap();
  for (const uci of ucis) pos.play(parseUci('crazyhouse')(uci)!);
  return pos;
};

test('capturing a promoted piece pockets a pawn', () => {
  const pos = playUcis('3qkbnr/4pppp/1Q~6/8/R7/1P6/2PP1PPP/1NBQKBNR/BPPRNPPp b Kk - 0 10', [
    'P@d7',
    'b6d8',
    'e8d8',
  ]);
  expect(pos.pockets!.p2['p-piece']).toBe(1);
  expect(pos.pockets!.p2['q-piece']).toBe(0);
  expect(pos.pockets!.p1['q-piece']).toBe(1);
});

test('a promoted piece keeps its marker through a fen', () => {
  const pos = playUcis('3qkbnr/4pppp/1Q~6/8/R7/1P6/2PP1PPP/1NBQKBNR/BPPRNPPp b Kk - 0 10', ['P@d7']);
  expect(Crazyhouse.toFen(pos.toSetup())).toContain('Q~');
});
