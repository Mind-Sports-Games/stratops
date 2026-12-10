import { Result } from '@badrap/result';
import { Board } from './board.js';
import * as fp from './fp.js';
import { defaultSetup, Material, type MaterialSide, RemainingChecks, type Setup } from './setup.js';
import { SquareSet } from './squareSet.js';
import {
  type Action,
  FILE_NAMES,
  type OpeningStep,
  type Piece,
  type PlayerIndex,
  PLAYERINDEXES,
  type Role,
  ROLES,
  type Rules,
  type Square,
} from './types.js';
import {
  charToRole,
  defined,
  dimensionsForRules,
  makeSquare,
  makeUci,
  opposite,
  parseSquare,
  parseUci,
  roleToChar,
  squareFile,
} from './util.js';

const O = fp.Option;
const R = fp.Result;

export const INITIAL_BOARD_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
export const INITIAL_EPD = INITIAL_BOARD_FEN + ' w KQkq -';
export const INITIAL_FEN = INITIAL_EPD + ' 0 1';
export const EMPTY_BOARD_FEN = '8/8/8/8/8/8/8/8';
export const EMPTY_EPD = EMPTY_BOARD_FEN + ' w - -';
export const EMPTY_FEN = EMPTY_EPD + ' 0 1';
export const COMMA_FEN_RULES = ['oware', 'togyzkumalak', 'bestemshe', 'mangala', 'backgammon', 'hyper', 'nackgammon'];
export const MANCALA_FEN_VARIANT = ['oware', 'togyzkumalak', 'bestemshe', 'mangala'];

export enum InvalidFen {
  Fen = 'ERR_FEN',
  Board = 'ERR_BOARD',
  Pockets = 'ERR_POCKETS',
  Turn = 'ERR_TURN',
  Castling = 'ERR_CASTLING',
  EpSquare = 'ERR_EP_SQUARE',
  LastMove = 'ERR_LAST_MOVE',
  RemainingChecks = 'ERR_REMAINING_CHECKS',
  Halfmoves = 'ERR_HALFMOVES',
  Fullmoves = 'ERR_FULLMOVES',
  PliesRemainingThisTurn = 'ERR_PLIESREMAINING',
  PlayerScore = 'ERR_PLAYER_SCORE',
  PlayerCaptures = 'ERR_PLAYER_CAPTURES',
  PassCount = 'ERR_PASS_COUNT',
  Ko = 'ERR_KO',
  BackgammonScore = 'ERR_BACKGAMMON_SCORE',
  Round = 'ERR_ROUND',
  BlackSeat = 'ERR_BLACK_SEAT',
  OpeningStep = 'ERR_OPENING_STEP',
}

export class FenError extends Error {}

const fenErr = (err: InvalidFen) => () => new FenError(err);

function nthIndexOf(haystack: string, needle: string, n: number): number {
  let index = haystack.indexOf(needle);
  while (n-- > 0) {
    if (index === -1) break;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return index;
}

function parseSmallUint(str: string): fp.Option<number> {
  return /^\d{1,4}$/.test(str) ? parseInt(str, 10) : undefined;
}

export function charToPiece(ch: string): Piece | undefined {
  const role = charToRole(ch);
  return role && { role, playerIndex: ch.toLowerCase() === ch ? 'p2' : 'p1' };
}

export const parseBoardFen = (rules: Rules) => (boardPart: string): Result<Board, FenError> => {
  const board = Board.empty(rules);
  const { ranks, files } = dimensionsForRules(rules);
  let rank = ranks - 1;
  let file = 0;
  if (!COMMA_FEN_RULES.includes(rules)) {
    let skipNext = false;
    for (let i = 0; i < boardPart.length; i++) {
      if (skipNext) {
        skipNext = false;
        continue;
      }
      const c = boardPart[i];
      if (c === '/' && file === files) {
        file = 0;
        rank--;
      } else {
        const step = parseInt(c, 10);
        if (step > 0) {
          // with amazons, we now have fens where two digits must
          // be parsed in a row. We'll use a look ahead here.
          let stepped = false;
          if (files > 9 && i < boardPart.length + 1 && parseInt(boardPart[i + 1]) >= 0) {
            const twoCharStep = parseInt(c + boardPart[i + 1]);
            if (twoCharStep > 0) {
              file += twoCharStep;
              stepped = true;
              skipNext = true;
            }
          }
          if (!stepped) {
            file += step;
          }
        } else {
          if (file >= files || rank < 0) return Result.err(new FenError(InvalidFen.Board));
          const square = file + rank * files;
          const isShogiPromotion = (rules === 'shogi' || rules === 'minishogi') && c === '+'
            && i + 1 < boardPart.length;
          const pieceChar = isShogiPromotion ? c + boardPart[i + 1] : c;
          if (isShogiPromotion) {
            ++i;
          }
          const piece = charToPiece(pieceChar);
          if (!piece) return Result.err(new FenError(InvalidFen.Board));
          if (boardPart[i + 1] === '~') {
            piece.promoted = true;
            i++;
          }
          board.set(square, piece);
          file++;
        }
      }
    }
  } else {
    for (const r of boardPart.split(' ')[0].split('/')) {
      for (const f of r.split(',')) {
        if (isNaN(+f)) {
          if (file >= files || rank < 0) return Result.err(new FenError(InvalidFen.Board));
          const square = file + rank * files;
          const count = f.slice(0, -1);
          const role = f.substring(f.length - 1).toLowerCase();
          const playerIndex = MANCALA_FEN_VARIANT.includes(rules)
            ? rank === 1
              ? 'p1'
              : 'p2'
            : f.substring(f.length - 1) === role
            ? 'p2'
            : 'p1';
          const piece = {
            role: `${role}${count}-piece`,
            playerIndex: playerIndex,
          } as Piece;
          board.set(square, piece);
          file++;
        } else {
          file += +f;
        }
      }
      if (rank !== 0 && file === files) {
        file = 0;
        rank--;
      }
    }
  }
  if (rank !== 0 || file !== files) return Result.err(new FenError(InvalidFen.Board));
  return Result.ok(board);
};

export const parsePockets = (rules: Rules) => (pocketPart: string): Result<Material, FenError> => {
  // TODO: What would the limit need to be for us right now?
  if (pocketPart.length > 64 * 4) return Result.err(new FenError(InvalidFen.Pockets));
  const pockets = Material.empty();
  if (COMMA_FEN_RULES.includes(rules)) {
    for (const p of pocketPart.split(',')) {
      const count = p.slice(0, -1);
      const role = p.substring(p.length - 1).toLowerCase();
      const playerIndex = p.substring(p.length - 1) === role ? 'p2' : 'p1';
      const piece = {
        role: `${role}${count}-piece`,
        playerIndex: playerIndex,
      } as Piece;
      pockets[piece.playerIndex][piece.role]++;
    }
  } else {
    for (const c of pocketPart) {
      const piece = charToPiece(c);
      if (!piece) return Result.err(new FenError(InvalidFen.Pockets));
      pockets[piece.playerIndex][piece.role]++;
    }
  }
  return Result.ok(pockets);
};

export const parseCastlingFen = (board: Board) => (castlingPart: fp.Option<string>): Result<SquareSet, FenError> =>
  fp.pipe(
    castlingPart,
    O.fold(
      castlingPart => {
        let unmovedRooks = SquareSet.empty();
        if (castlingPart === '-') return unmovedRooks;
        if (!/^[KQABCDEFGH]{0,2}[kqabcdefgh]{0,2}$/.test(castlingPart)) {
          return undefined;
        }
        for (const c of castlingPart) {
          const lower = c.toLowerCase();
          const playerIndex = c === lower ? 'p2' : 'p1';
          const backrank = SquareSet.backrank64(playerIndex).intersect(board[playerIndex]);
          let candidates: Iterable<Square>;
          if (lower === 'q') candidates = backrank;
          else if (lower === 'k') candidates = backrank.reversed();
          else candidates = SquareSet.fromSquare(lower.charCodeAt(0) - 'a'.charCodeAt(0)).intersect(backrank);
          for (const square of candidates) {
            if (board['k-piece'].has(square) && !board.promoted.has(square)) break;
            if (board['r-piece'].has(square)) {
              unmovedRooks = unmovedRooks.with(square);
              break;
            }
          }
        }
        return unmovedRooks;
      },
      () => SquareSet.empty(),
    ),
    O.toResult(fenErr(InvalidFen.Castling)),
  );

export const checksToWin = (rules: Rules): number => (rules === '3check' ? 3 : 5);

export const parseRemainingChecks = (
  part: string,
  toWin: number,
): Result<fp.Option<RemainingChecks>, FenError> => {
  const parts = part.split('+');
  if (parts.length === 3 && parts[0] === '') {
    const p1 = parseSmallUint(parts[1]);
    const p2 = parseSmallUint(parts[2]);
    if (!defined(p1) || p1 > toWin || !defined(p2) || p2 > toWin) {
      return Result.err(new FenError(InvalidFen.RemainingChecks));
    }
    return Result.ok(new RemainingChecks(toWin - p1, toWin - p2));
  } else if (parts.length === 2) {
    const p1 = parseSmallUint(parts[0]);
    const p2 = parseSmallUint(parts[1]);
    if (!defined(p1) || p1 > toWin || !defined(p2) || p2 > toWin) {
      return Result.err(new FenError(InvalidFen.RemainingChecks));
    }
    return Result.ok(new RemainingChecks(p1, p2));
  } else return Result.err(new FenError(InvalidFen.RemainingChecks));
};

export const parseRemainingChecksOpt = (
  part: fp.Option<string>,
  toWin: number,
): Result<fp.Option<RemainingChecks>, FenError> =>
  fp.pipe(
    part,
    O.fold(
      p => parseRemainingChecks(p, toWin),
      () => Result.ok(undefined),
    ),
  );

type BoardAndPocketStrings = {
  board: string;
  pockets?: string;
};
// Extracts the board and pocket portions of the string
export const boardAndPocketStrings = (rules: Rules) => (boardPart: string): Result<BoardAndPocketStrings, FenError> => {
  const { ranks } = dimensionsForRules(rules);
  if (boardPart.endsWith(']')) {
    const pocketStart = boardPart.indexOf('[');
    if (pocketStart === -1) return Result.err(new FenError(InvalidFen.Fen));
    return Result.ok({
      board: boardPart.substr(0, pocketStart),
      pockets: boardPart.substr(pocketStart + 1, boardPart.length - 1 - pocketStart - 1),
    });
  } else {
    const pocketStart = nthIndexOf(boardPart, '/', ranks - 1);
    if (pocketStart === -1) {
      return Result.ok({ board: boardPart });
    } else {
      return Result.ok({
        board: boardPart.substr(0, pocketStart),
        pockets: boardPart.substr(pocketStart + 1),
      });
    }
  }
};

type BoardAndOptPockets = {
  board: Board;
  pockets?: Material;
};
export const parseBoardAndOptPockets =
  (rules: Rules) => (boardAndPockets: BoardAndPocketStrings): Result<BoardAndOptPockets, FenError> =>
    parseBoardFen(rules)(boardAndPockets.board).chain(board =>
      defined(boardAndPockets.pockets)
        ? parsePockets(rules)(boardAndPockets.pockets).map(pockets => ({ board, pockets }))
        : Result.ok({ board })
    );

type BoardAndPockets = {
  board: Board;
  pockets: Material;
};
const parseBoardAndPockets = (rules: Rules) => (boardAndPockets: string): Result<BoardAndPockets, FenError> =>
  fp.pipe(
    boardAndPockets,
    boardAndPocketStrings(rules),
    R.flatMap(({ board, pockets }) =>
      R.zip([
        parseBoardFen(rules)(board),
        fp.pipe(pockets, O.flatMapErr(parsePockets(rules), fenErr(InvalidFen.Pockets))),
      ])
    ),
    R.map(([board, pockets]) => ({ board, pockets })),
  );

export const parsePlayerTurn =
  (p1Char = 'w', p2Char = 'b') => (turnPart: fp.Option<string>): Result<PlayerIndex, FenError> =>
    fp.pipe(
      turnPart,
      O.fold(
        (turnPart: string) =>
          turnPart.toLowerCase() === p1Char.toLowerCase()
            ? Result.ok('p1')
            : turnPart.toLowerCase() === p2Char.toLowerCase()
            ? Result.ok('p2')
            : Result.err(fenErr(InvalidFen.Turn)()),
        () => Result.ok('p1'),
      ),
    );

export const parseMoves =
  (min: number, def: number) => (err: () => Error) => (part: fp.Option<string>): Result<number, FenError> =>
    fp.pipe(
      part,
      O.fold(
        part =>
          fp.pipe(
            part,
            O.flatMap(parseSmallUint),
            O.map(fullmoves => Math.max(min, fullmoves)),
            O.toResult(err),
          ),
        () => Result.ok(def),
      ),
    );

export const parseHalfMoves = (part: fp.Option<string>): Result<number, FenError> =>
  parseMoves(0, 0)(fenErr(InvalidFen.Halfmoves))(part);

export const parseFullMoves = (part: fp.Option<string>): Result<number, FenError> =>
  parseMoves(1, 1)(fenErr(InvalidFen.Fullmoves))(part);

export const parsePliesRemainingThisTurn = (part: fp.Option<string>): Result<number, FenError> =>
  parseMoves(0, 0)(fenErr(InvalidFen.PliesRemainingThisTurn))(part);

const parseFenUint = (err: () => Error) => (part: fp.Option<string>): Result<number, FenError> =>
  fp.pipe(part, O.flatMap(parseSmallUint), O.toResult(err));

export const parseScore = parseFenUint(fenErr(InvalidFen.PlayerScore));
export const parseCaptures = parseFenUint(fenErr(InvalidFen.PlayerCaptures));
export const parsePassCount = parseFenUint(fenErr(InvalidFen.PassCount));
export const parseRound = parseFenUint(fenErr(InvalidFen.Round));

export const parseFenSquare = (rules: Rules) => (part: fp.Option<string>): Result<fp.Option<Square>, FenError> =>
  fp.pipe(
    part,
    O.filter(part => part !== '-'),
    O.fold(
      part => fp.pipe(part, parseSquare(rules), O.toResultOption(fenErr(InvalidFen.EpSquare))),
      () => Result.ok(undefined),
    ),
  );

export const parseLastMove = (rules: Rules) => (part: fp.Option<string>): Result<fp.Option<Action>, FenError> =>
  fp.pipe(
    part,
    O.filter(part => part.includes('½')),
    O.map(part => part.substr(1)),
    O.fold(
      part => fp.pipe(part, parseUci(rules), O.toResultOption(fenErr(InvalidFen.LastMove))),
      () => Result.ok(undefined),
    ),
  );

// ------------------------------------------------------------------------------
// Mancala FEN parsing
const mancalaPlayerTurn = parsePlayerTurn('s', 'n');

const parseMancalaFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardPart, ...parts] = fen.split(' ');

  if (parts.length !== 4) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  return fp
    .resultZip([
      parseBoardFen(rules)(boardPart),
      parseScore(parts[0]),
      parseScore(parts[1]),
      mancalaPlayerTurn(parts[2]),
      parseFullMoves(parts[3]),
    ])
    .map(([board, southScore, northScore, turn, fullmoves]) => ({
      ...defaultSetup(),
      board,
      turn,
      fullmoves,
      southScore,
      northScore,
    }));
};

// ------------------------------------------------------------------------------
// Abalone FEN parsing — parsers registered by Abalone/GrandAbalone at load time
type AbaloneSetupParser = (fen: string) => Result<Setup, FenError>;
const abaloneSetupParsers = new Map<string, AbaloneSetupParser>();
export const registerAbaloneFenParser = (rules: string, parser: AbaloneSetupParser): void => {
  abaloneSetupParsers.set(rules, parser);
};
const parseAbaloneFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const parser = abaloneSetupParsers.get(rules);
  if (!parser) return Result.err(new FenError(InvalidFen.Fen));
  return parser(fen);
};

// Abalone FEN writing — writers registered by Abalone/GrandAbalone at load time
type AbaloneBoardWriter = (board: Board) => string;
const abaloneBoardWriters = new Map<string, AbaloneBoardWriter>();
export const registerAbaloneFenWriter = (rules: string, writer: AbaloneBoardWriter): void => {
  abaloneBoardWriters.set(rules, writer);
};
const abalonePlayerTurn = (setup: Setup): string => (setup.turn === 'p1' ? 'b' : 'w');
const makeAbaloneFen = (rules: Rules) => (setup: Setup): string => {
  const writer = abaloneBoardWriters.get(rules);
  if (!writer) return '';
  const p1Captures = (setup.p1Captures as number | undefined) ?? 0;
  const p2Captures = (setup.p2Captures as number | undefined) ?? 0;
  return [
    writer(setup.board),
    `${p1Captures}`,
    `${p2Captures}`,
    abalonePlayerTurn(setup),
    `${Math.max(0, Math.min(setup.halfmoves, 9999))}`,
    `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
  ].join(' ');
};

// ------------------------------------------------------------------------------
// Go FEN parsing
const parseKo = (part: fp.Option<string>): Result<fp.Option<number>> => {
  return fp.pipe(
    part,
    O.toResult(fenErr(InvalidFen.Ko)),
    R.flatMap(part => {
      if (part === '-') return Result.ok(undefined);
      return parseScore(part);
    }),
  );
};

const parseGoFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardAndPockets, ...parts] = fen.split(' ');

  if (parts.length !== 9) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  return fp
    .resultZip([
      parseBoardAndPockets(rules)(boardAndPockets),
      parsePlayerTurn()(parts[0]),
      parseKo(parts[1]),
      parseScore(parts[2]),
      parseScore(parts[3]),
      parseCaptures(parts[4]),
      parseCaptures(parts[5]),
      parseScore(parts[6]),
      parsePassCount(parts[7]),
      parseFullMoves(parts[8]),
    ])
    .map(([{ board, pockets }, turn, ko, p1Score, p2Score, p1Captures, p2Captures, komi, passCount, fullmoves]) => ({
      ...defaultSetup(),
      board,
      pockets,
      turn,
      p1Score,
      p2Score,
      p1Captures,
      p2Captures,
      ko,
      komi,
      passCount,
      fullmoves,
    }));
};

export const makeGoFen = (rules: Rules) => (setup: Setup, opts?: FenOpts): string => {
  return [
    makeBoardFen(rules)(setup.board, opts) + (setup.pockets ? `[${makePockets(rules)(setup.pockets)}]` : ''),
    playerTurn(setup),
    fp.pipe(
      setup.ko,
      O.map(n => `${n}`),
      O.unwrapOr('-'),
    ),
    int(setup.p1Score),
    int(setup.p2Score),
    int(setup.p1Captures),
    int(setup.p2Captures),
    int(setup.komi),
    int(setup.passCount),
    int(setup.fullmoves),
  ].join(' ');
};

export const makeOthelloFen = (rules: Rules) => (setup: Setup, opts?: FenOpts): string => {
  return [
    makeBoardFen(rules)(setup.board, opts) + (setup.pockets
      ? `[${makePockets(rules)(setup.pockets)}]`
      : '/PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPpppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp'),
    playerTurn(setup),
    '-',
    '-',
    int(setup.passCount),
    int(setup.fullmoves),
  ].join(' ');
};

// ------------------------------------------------------------------------------
// Backgammon fens
export const parseBackgammonFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardAndPockets, ...parts] = fen.split(' ');

  // FEN format: board unusedDice usedDice turn p1Score p2Score [cube] fullmoves
  // cube field is optional (present when doubling cube is in use)
  const hasCube = parts.length === 7;
  if (parts.length !== 6 && parts.length !== 7) {
    return Result.err(new FenError(InvalidFen.Fen));
  }
  const fullmovesIdx = hasCube ? 6 : 5;

  return fp
    .resultZip([
      parseBoardAndPockets(rules)(boardAndPockets),
      Result.ok(parts[0]),
      Result.ok(parts[1]),
      parsePlayerTurn()(parts[2]),
      parseScore(parts[3]),
      parseScore(parts[4]),
      parseFullMoves(parts[fullmovesIdx]),
    ])
    .map(([{ board, pockets }, unusedDice, usedDice, turn, p1Score, p2Score, fullmoves]) => ({
      ...defaultSetup(),
      board,
      pockets,
      turn,
      p1Score,
      p2Score,
      fullmoves,
      unusedDice,
      usedDice,
    }));
};

// ------------------------------------------------------------------------------
// Dameo FEN parsing
// W:Wa1,b1,b2,c1,c2,c3,d1,d2,d3,e1,e2,e3,f1,f2,f3,g1,g2,h1:Ba8,b7,b8,c6,c7,c8,d6,d7,d8,e6,e7,e8,f6,f7,f8,g7,g8,h8:H0:F1

const parseDameoBoardFen = (rules: Rules) => (boardPart1: string, boardPart2: string): Result<Board, FenError> => {
  const board = Board.empty(rules);
  const { files } = dimensionsForRules(rules);
  for (const pieceList of [boardPart1, boardPart2]) {
    if (pieceList.length === 1) continue;
    const playerIndex = pieceList[0] === 'W' ? 'p1' : 'p2';
    for (const pieceStr of pieceList.slice(1).split(',')) {
      let key;
      /* Possible roles: m = man, k = king,
      g = ghostman, p = ghostking, a = activeman, b = activeking */
      let role: string;
      if (pieceStr.length === 2) {
        role = 'm-piece';
        key = pieceStr;
      } else {
        role = `${pieceStr[0].toLowerCase()}-piece`;
        key = pieceStr.slice(1);
      }
      const piece = {
        role: role,
        playerIndex: playerIndex,
      } as Piece;
      const file = key[0].charCodeAt(0) - 97;
      const rank = parseInt(key.slice(1));
      const square = file + rank * files;
      board.set(square, piece);
    }
  }
  return Result.ok(board);
};

const parseDameoFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const parts = fen.split(':');
  if (parts.length !== 5) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  return fp
    .resultZip([
      parseDameoBoardFen(rules)(parts[1], parts[2]),
      parsePlayerTurn('W', 'B')(parts[0]),
      parseFullMoves(parts[4].slice(1)),
    ])
    .map(([board, turn, fullmoves]) => ({
      ...defaultSetup(),
      board,
      turn,
      fullmoves,
    }));
};

// ------------------------------------------------------------------------------
// Entropy fens
// 7/7/7/7/7/7/7[] w 0 0 1 1 : board[pocket] turn p1Score p2Score round fullmoves
export const parseEntropyFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardAndPockets, ...parts] = fen.split(' ');

  if (parts.length !== 5) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  return fp
    .resultZip([
      parseBoardAndPockets(rules)(boardAndPockets),
      parsePlayerTurn()(parts[0]),
      parseScore(parts[1]),
      parseScore(parts[2]),
      parseRound(parts[3]),
      parseFullMoves(parts[4]),
    ])
    .map(([{ board, pockets }, turn, p1Score, p2Score, round, fullmoves]) => ({
      ...defaultSetup(),
      board,
      pockets,
      turn,
      p1Score,
      p2Score,
      round,
      fullmoves,
    }));
};

export const makeEntropyFen = (rules: Rules) => (setup: Setup, opts?: FenOpts): string =>
  [
    `${makeBoardFen(rules)(setup.board, opts)}[${setup.pockets ? makePockets(rules)(setup.pockets) : ''}]`,
    playerTurn(setup),
    playerScores(setup.p1Score, setup.p2Score),
    `${fp.Option.unwrapOr(1)(setup.round)}`,
    `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
  ].join(' ');

// ------------------------------------------------------------------------------
// Five in a row fens
// 15/15/15/15/15/15/15/15/15/15/15/15/15/15/15 b 1 o 1 : board nextColour blackSeat openingStep fullmoves
// Pente adds each seat's captured stones, P1's first: board nextColour blackSeat openingStep p1 p2 fullmoves
// A stone's letter is its colour; it belongs to whichever seat currently plays that colour.
// A lowercase b is one of renju's offered fifth stones, waiting beside the board for white's drop on one of them.
// Renju's opening step z marks a game black lost to a forbidden action, which no line of five shows.
// The stones are kept outside the Board, whose SquareSets cannot hold a 15x15 board.
const FIVE_IN_A_ROW_STONES: Partial<Record<string, Role>> = { B: 'b-piece', W: 'w-piece' };
const FIVE_IN_A_ROW_OFFERED = 'b';

export type FiveInARowCaptures = Record<PlayerIndex, number>;

export const fiveInARowScored = (rules: Rules): boolean => rules === 'pente';

export const fiveInARowOpeningSteps = (rules: Rules): readonly OpeningStep[] =>
  rules === 'renju' ? ['p', 'q', 'x', 'k', '-', 'z'] : ['o', 'c', 's', 'f', '-'];

export const fiveInARowOtherColour = (role: Role): Role => role === 'b-piece' ? 'w-piece' : 'b-piece';

export const fiveInARowSeatOf = (role: Role, blackSeat: PlayerIndex): PlayerIndex =>
  role === 'b-piece' ? blackSeat : opposite(blackSeat);

// captured stones still count as dropped, so black and white alternate from the first stone
export const fiveInARowDropped = (
  stones: Map<Square, Role>,
  blackSeat: PlayerIndex,
  captures: FiveInARowCaptures,
  role: Role,
): number => {
  const onBoard = [...stones.values()].filter(stone => stone === role).length;
  return onBoard + captures[fiveInARowSeatOf(fiveInARowOtherColour(role), blackSeat)];
};

export const fiveInARowNextColour = (
  stones: Map<Square, Role>,
  blackSeat: PlayerIndex,
  captures: FiveInARowCaptures,
): Role =>
  fiveInARowDropped(stones, blackSeat, captures, 'b-piece')
      === fiveInARowDropped(stones, blackSeat, captures, 'w-piece')
    ? 'b-piece'
    : 'w-piece';

// one seat drops both colours through the opening and the swap2 pair, and white drops black's fifth on an offered point
export const fiveInARowSeatToMove = (
  stones: Map<Square, Role>,
  blackSeat: PlayerIndex,
  captures: FiveInARowCaptures,
  openingStep: OpeningStep,
): PlayerIndex => {
  if (openingStep === 'o') return 'p1';
  if (openingStep === 's') return 'p2';
  const seatOfNext = fiveInARowSeatOf(fiveInARowNextColour(stones, blackSeat, captures), blackSeat);
  return openingStep === 'k' ? opposite(seatOfNext) : seatOfNext;
};

export const parseFiveInARowStones = (rules: Rules) =>
(
  boardPart: string,
): Result<{ stones: Map<Square, Role>; offered: Square[] }, FenError> => {
  const { ranks, files } = dimensionsForRules(rules);
  const rows = boardPart.split('/');
  if (rows.length !== ranks) return Result.err(new FenError(InvalidFen.Board));
  const stones = new Map<Square, Role>();
  const offered: Square[] = [];
  for (const [index, row] of rows.entries()) {
    const rank = ranks - 1 - index;
    let file = 0;
    for (const token of row.match(/\d+|./g) ?? []) {
      if (/^\d+$/.test(token)) {
        file += parseInt(token, 10);
      } else {
        const role = FIVE_IN_A_ROW_STONES[token];
        if ((!role && token !== FIVE_IN_A_ROW_OFFERED) || file >= files) {
          return Result.err(new FenError(InvalidFen.Board));
        }
        if (role) stones.set(file + rank * files, role);
        else offered.push(file + rank * files);
        file++;
      }
    }
    if (file !== files) return Result.err(new FenError(InvalidFen.Board));
  }
  return Result.ok({ stones, offered: offered.sort((a, b) => a - b) });
};

export const makeFiveInARowStones = (rules: Rules) => (stones: Map<Square, Role>, offered: Square[] = []): string => {
  const { ranks, files } = dimensionsForRules(rules);
  const rows: string[] = [];
  for (let rank = ranks - 1; rank >= 0; rank--) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < files; file++) {
      const square = file + rank * files;
      const role = stones.get(square);
      const char = role ? roleToChar(role).toUpperCase() : offered.includes(square) ? FIVE_IN_A_ROW_OFFERED : '';
      if (!char) empty++;
      else {
        row += `${empty || ''}${char}`;
        empty = 0;
      }
    }
    rows.push(`${row}${empty || ''}`);
  }
  return rows.join('/');
};

// each opening step holds only so many dropped stones, and only renju's offer10 holds offered ones
const fiveInARowStepFits = (openingStep: OpeningStep, dropped: number, offered: number): boolean => {
  switch (openingStep) {
    case 'o':
      return dropped < 3 && offered === 0;
    case 'c':
      return dropped === 3 && offered === 0;
    case 's':
      return dropped >= 3 && dropped < 5 && offered === 0;
    case 'f':
      return dropped === 5 && offered === 0;
    case 'p':
      return dropped <= 5 && offered === 0;
    case 'q':
      return dropped >= 1 && dropped <= 5 && offered === 0;
    case 'x':
      return dropped === 4 && offered < 10;
    case 'k':
      return dropped === 4 && offered === 10;
    default:
      return offered === 0;
  }
};

export const parseFiveInARowFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardPart, ...parts] = fen.split(' ');
  const scored = fiveInARowScored(rules);

  if (parts.length !== (scored ? 6 : 4)) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  const blackSeat: PlayerIndex | undefined = parts[1] === '1' ? 'p1' : parts[1] === '2' ? 'p2' : undefined;
  const openingStep = fiveInARowOpeningSteps(rules).find(step => step === parts[2]);

  return fp
    .resultZip([
      parseFiveInARowStones(rules)(boardPart),
      blackSeat ? Result.ok(blackSeat) : Result.err(new FenError(InvalidFen.BlackSeat)),
      openingStep ? Result.ok(openingStep) : Result.err(new FenError(InvalidFen.OpeningStep)),
      scored ? parseCaptures(parts[3]) : Result.ok(0),
      scored ? parseCaptures(parts[4]) : Result.ok(0),
      parseFullMoves(parts[scored ? 5 : 3]),
    ])
    .chain(([{ stones, offered }, blackSeat, openingStep, p1Captures, p2Captures, fullmoves]) => {
      const captures = { p1: p1Captures, p2: p2Captures };
      if (parts[0] !== roleToChar(fiveInARowNextColour(stones, blackSeat, captures))) {
        return Result.err(new FenError(InvalidFen.Turn));
      }
      const dropped = fiveInARowDropped(stones, blackSeat, captures, 'b-piece')
        + fiveInARowDropped(stones, blackSeat, captures, 'w-piece');
      if (!fiveInARowStepFits(openingStep, dropped, offered.length)) {
        return Result.err(new FenError(InvalidFen.OpeningStep));
      }
      return Result.ok({
        ...defaultSetup(),
        board: Board.empty(rules),
        unmovedRooks: SquareSet.empty(),
        stones,
        offered,
        turn: fiveInARowSeatToMove(stones, blackSeat, captures, openingStep),
        blackSeat,
        openingStep,
        ...(scored ? { p1Captures, p2Captures } : {}),
        fullmoves,
      });
    });
};

export const makeFiveInARowFen = (rules: Rules) => (setup: Setup): string => {
  const stones = setup.stones ?? new Map<Square, Role>();
  const blackSeat = setup.blackSeat ?? 'p1';
  const captures = { p1: setup.p1Captures ?? 0, p2: setup.p2Captures ?? 0 };
  return [
    makeFiveInARowStones(rules)(stones, setup.offered),
    roleToChar(fiveInARowNextColour(stones, blackSeat, captures)),
    blackSeat === 'p1' ? '1' : '2',
    setup.openingStep ?? '-',
    ...(fiveInARowScored(rules) ? [`${captures.p1}`, `${captures.p2}`] : []),
    `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
  ].join(' ');
};

// ------------------------------------------------------------------------------
// Yonkoma: "<board> <player> <fullmove>", the board rank by rank from the top, C a p1
// checker and c a p2 one, a run of empty squares as its length (two digits on these boards)
const YONKOMA_RULES: Rules[] = ['yonkoma10x10', 'yonkoma12x12'];

export const isYonkomaRules = (rules: Rules): boolean => YONKOMA_RULES.includes(rules);

export const parseYonkomaCheckers = (rules: Rules) => (boardPart: string): Result<Map<Square, Piece>, FenError> => {
  const { ranks, files } = dimensionsForRules(rules);
  const rows = boardPart.split('/');
  if (rows.length !== ranks) return Result.err(new FenError(InvalidFen.Board));
  const checkers = new Map<Square, Piece>();
  for (const [index, row] of rows.entries()) {
    const rank = ranks - 1 - index;
    let file = 0;
    for (const token of row.match(/\d+|./g) ?? []) {
      if (/^\d+$/.test(token)) {
        if (token.startsWith('0')) return Result.err(new FenError(InvalidFen.Board));
        file += parseInt(token, 10);
      } else {
        if ((token !== 'C' && token !== 'c') || file >= files) return Result.err(new FenError(InvalidFen.Board));
        checkers.set(file + rank * files, { role: 'c-piece', playerIndex: token === 'C' ? 'p1' : 'p2' });
        file++;
      }
    }
    if (file !== files) return Result.err(new FenError(InvalidFen.Board));
  }
  return Result.ok(checkers);
};

export const parseYonkomaFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardPart, ...parts] = fen.split(' ');
  if (parts.length !== 2) return Result.err(new FenError(InvalidFen.Fen));
  const turn: PlayerIndex | undefined = parts[0] === 'w' ? 'p1' : parts[0] === 'b' ? 'p2' : undefined;
  return fp
    .resultZip([
      parseYonkomaCheckers(rules)(boardPart),
      turn ? Result.ok(turn) : Result.err(new FenError(InvalidFen.Turn)),
      parseFullMoves(parts[1]),
    ])
    .map(([checkers, turn, fullmoves]) => ({
      ...defaultSetup(),
      board: Board.empty(rules),
      unmovedRooks: SquareSet.empty(),
      checkers,
      turn,
      fullmoves,
    }));
};

export const makeYonkomaCheckers = (rules: Rules) => (checkers: Map<Square, Piece>): string => {
  const { ranks, files } = dimensionsForRules(rules);
  const rows: string[] = [];
  for (let rank = ranks - 1; rank >= 0; rank--) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < files; file++) {
      const piece = checkers.get(file + rank * files);
      if (!piece) empty++;
      else {
        if (empty > 0) row += empty;
        empty = 0;
        row += piece.playerIndex === 'p1' ? 'C' : 'c';
      }
    }
    if (empty > 0) row += empty;
    rows.push(row);
  }
  return rows.join('/');
};

export const makeYonkomaFen = (rules: Rules) => (setup: Setup): string =>
  [
    makeYonkomaCheckers(rules)(setup.checkers ?? new Map()),
    setup.turn === 'p1' ? 'w' : 'b',
    `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
  ].join(' ');

// ------------------------------------------------------------------------------
// Default fens
export const parseDefaultFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  const [boardPart, ...originalParts] = fen.split(' ');
  const lastMoveParts = originalParts.filter(f => f.includes('½'));
  const parts = originalParts.filter(f => !f.includes('½'));

  if (parts.length > 6) {
    return Result.err(new FenError(InvalidFen.Fen));
  }

  const hasEarlyRemainingChecks = parts.length > 3 ? parts[3].includes('+') : false;

  // Board and pockets
  return boardAndPocketStrings(rules)(boardPart)
    .chain(parseBoardAndOptPockets(rules))
    .chain(({ board, pockets }) => {
      return fp
        .resultZip([
          fp.pipe(parts[0], parsePlayerTurn()),
          parseCastlingFen(board)(parts[1]),
          parseFenSquare(rules)(parts[2]),
          parseRemainingChecksOpt(hasEarlyRemainingChecks ? parts[3] : parts[5], checksToWin(rules)),
          parseHalfMoves(hasEarlyRemainingChecks ? parts[4] : parts[3]),
          parseFullMoves(hasEarlyRemainingChecks ? parts[5] : parts[4]),
          parseLastMove(rules)(lastMoveParts[0]),
        ])
        .map(([turn, unmovedRooks, epSquare, remainingChecks, halfmoves, fullmoves, lastMove]) => ({
          board,
          pockets,
          turn,
          unmovedRooks,
          remainingChecks,
          epSquare,
          halfmoves,
          fullmoves: Math.max(1, fullmoves),
          lastMove,
        }));
    });
};

// ------------------------------------------------------------------------------
// Regular fen parsing
export const parseFen = (rules: Rules) => (fen: string): Result<Setup, FenError> => {
  if (rules === 'oware' || rules === 'togyzkumalak' || rules === 'bestemshe' || rules === 'mangala') {
    return parseMancalaFen(rules)(fen);
  } else if (rules === 'go9x9' || rules === 'go13x13' || rules === 'go19x19') {
    return parseGoFen(rules)(fen);
  } else if (rules === 'backgammon' || rules === 'hyper' || rules === 'nackgammon') {
    return parseBackgammonFen(rules)(fen);
  } else if (rules === 'abalone' || rules === 'grandabalone') {
    return parseAbaloneFen(rules)(fen);
  }
  if (rules === 'dameo') {
    return parseDameoFen(rules)(fen);
  }
  if (rules === 'entropy') {
    return parseEntropyFen(rules)(fen);
  }
  if (rules === 'gomoku' || rules === 'pente' || rules === 'renju') {
    return parseFiveInARowFen(rules)(fen);
  }
  if (isYonkomaRules(rules)) {
    return parseYonkomaFen(rules)(fen);
  }
  return parseDefaultFen(rules)(fen);
};

interface FenOpts {
  promoted?: boolean;
  shredder?: boolean;
  epd?: boolean;
}

export function parsePiece(str: string): Piece | undefined {
  if (!str) return;
  const piece = charToPiece(str[0]);
  if (!piece) return;
  if (str.length === 2 && str[1] === '~') piece.promoted = true;
  else if (str.length > 1) return;
  return piece;
}

export function makePiece(piece: Piece, opts?: FenOpts): string {
  let r = roleToChar(piece.role);
  if (piece.playerIndex === 'p1') r = r.toUpperCase();
  if (opts?.promoted && piece.promoted) r += '~';
  return r;
}

export const makeCFPiece = (rules: Rules) => (piece: Piece, endOfRank: boolean): string => {
  const letter = piece.role.charAt(0);
  const roleLetter = MANCALA_FEN_VARIANT.includes(rules)
    ? letter.toUpperCase()
    : piece.playerIndex === 'p1'
    ? letter.toUpperCase()
    : letter;
  const count = piece.role.split('-')[0].substring(1);
  return count + roleLetter + (endOfRank ? '' : ',');
};

export const makeBoardFen = (rules: Rules) => (board: Board, opts?: FenOpts): string => {
  const { ranks, files } = dimensionsForRules(rules);
  let fen = '';
  let empty = 0;
  for (let rank: number = ranks - 1; rank >= 0; rank--) {
    for (let file = 0; file < files; file++) {
      const square = file + rank * files;
      const piece = board.get(square);
      if (!piece) empty++;
      else {
        if (empty > 0) {
          fen += empty;
          fen += COMMA_FEN_RULES.includes(rules) ? ',' : '';
          empty = 0;
        }
        fen += COMMA_FEN_RULES.includes(rules)
          ? makeCFPiece(rules)(piece, file === files - 1)
          : makePiece(piece, opts);
      }

      if (file === files - 1) {
        if (empty > 0) {
          fen += empty;
          empty = 0;
        }
        if (rank !== 0) fen += '/';
      }
    }
  }
  return fen;
};

export function makePocket(material: MaterialSide): string {
  return ROLES.map(role => roleToChar(role).repeat(material[role])).join('');
}

export function makeCommaFenPocket(material: MaterialSide, playerIndex: PlayerIndex): string {
  return ROLES.map(role => {
    const r = role.split('-')[0];
    const count = r.slice(1);
    const rp = playerIndex === 'p1' ? r.substring(0, 1).toUpperCase() : r.substring(0, 1);
    return (count + rp).repeat(material[role]);
  }).join('');
}

export const makePockets = (rules: Rules) => (pocket: Material): string => {
  if (COMMA_FEN_RULES.includes(rules)) {
    if (makeCommaFenPocket(pocket.p1, 'p1') !== '' && makeCommaFenPocket(pocket.p2, 'p2') !== '') {
      return [makeCommaFenPocket(pocket.p1, 'p1'), makeCommaFenPocket(pocket.p2, 'p2')].join(',');
    } else {
      return makeCommaFenPocket(pocket.p1, 'p1') + makeCommaFenPocket(pocket.p2, 'p2');
    }
  } else return makePocket(pocket.p1).toUpperCase() + makePocket(pocket.p2);
};

export const makeCastlingFen = (rules: Rules) => (board: Board, unmovedRooks: SquareSet, opts?: FenOpts): string => {
  const shredder = opts?.shredder;
  let fen = '';
  for (const playerIndex of PLAYERINDEXES) {
    const backrank = SquareSet.backrank64(playerIndex);
    const king = board.kingOf(playerIndex);
    if (!defined(king) || !backrank.has(king)) continue;
    const candidates = board.pieces(playerIndex, 'r-piece').intersect(backrank);
    for (const rook of unmovedRooks.intersect(candidates).reversed()) {
      if (!shredder && rook === candidates.first() && rook < king) {
        fen += playerIndex === 'p1' ? 'Q' : 'q';
      } else if (!shredder && rook === candidates.last() && king < rook) {
        fen += playerIndex === 'p1' ? 'K' : 'k';
      } else {
        const file = FILE_NAMES[squareFile(rules)(rook)];
        fen += playerIndex === 'p1' ? file.toUpperCase() : file;
      }
    }
  }
  return fen || '-';
};

export function makeRemainingChecks(checks: RemainingChecks, toWin: number): string {
  return `+${toWin - checks.p1}+${toWin - checks.p2}`;
}
export function mancalaScore(northScore: number | undefined, southScore: number | undefined): string {
  if (!northScore) northScore = 0;
  if (!southScore) southScore = 0;
  return `${southScore} ${northScore}`;
}

const int = (i: fp.Option<number>): string => `${fp.Option.unwrapOr(0)(i)}`;

export function playerScores(p1Score: fp.Option<number>, p2Score: fp.Option<number>): string {
  const withDefault = fp.Option.unwrapOr(0);
  return `${withDefault(p1Score)} ${withDefault(p2Score)}`;
}
export function backgammonDice(unusedDice: fp.Option<string>, usedDice: fp.Option<string>): string {
  const withDefault = fp.Option.unwrapOr('-');
  return `${withDefault(unusedDice)} ${withDefault(usedDice)}`;
}

const owareMancalaFenParts = (setup: Setup): string[] => [
  mancalaScore(setup.northScore, setup.southScore),
  setup.turn === 'p1' ? 'S' : 'N',
  `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
];

const backgammonFenParts = (setup: Setup): string[] => [
  backgammonDice(setup.unusedDice, setup.usedDice),
  setup.turn === 'p1' ? 'w' : 'b',
  playerScores(setup.p1Score, setup.p2Score),
  '0',
  `${Math.max(1, Math.min(setup.fullmoves, 9999))}`,
];

const playerTurn = (setup: Setup): string => (setup.turn === 'p1' ? 'w' : 'b');

export const makeLastMove = (rules: Rules) => (move: Action): string => `½${makeUci(rules)(move)}`;

const chessVariantFenParts = (rules: Rules) => (setup: Setup, opts?: FenOpts): string[] => [
  playerTurn(setup),
  makeCastlingFen(rules)(setup.board, setup.unmovedRooks, opts),
  defined(setup.epSquare) ? makeSquare(rules)(setup.epSquare) : '-',
  ...(opts?.epd
    ? []
    : [`${Math.max(0, Math.min(setup.halfmoves, 9999))}`, `${Math.max(1, Math.min(setup.fullmoves, 9999))}`]),
  ...(setup.remainingChecks ? [makeRemainingChecks(setup.remainingChecks, checksToWin(rules))] : []),
];

export const makeFen = (rules: Rules) => (setup: Setup, opts?: FenOpts): string => {
  if (rules === 'go9x9' || rules === 'go13x13' || rules === 'go19x19') {
    return makeGoFen(rules)(setup, opts);
  }
  if (rules === 'flipello' || rules === 'flipello10' || rules === 'antiflipello' || rules === 'octagonflipello') {
    return makeOthelloFen(rules)(setup, opts);
  }
  if (rules === 'abalone' || rules === 'grandabalone') {
    return makeAbaloneFen(rules)(setup);
  }
  if (rules === 'entropy') {
    return makeEntropyFen(rules)(setup, opts);
  }
  if (rules === 'gomoku' || rules === 'pente' || rules === 'renju') {
    return makeFiveInARowFen(rules)(setup);
  }
  if (isYonkomaRules(rules)) {
    return makeYonkomaFen(rules)(setup);
  }
  return [
    makeBoardFen(rules)(setup.board, opts) + (setup.pockets ? `[${makePockets(rules)(setup.pockets)}]` : ''),
    ...(MANCALA_FEN_VARIANT.includes(rules)
      ? owareMancalaFenParts(setup)
      : rules === 'backgammon' || rules === 'hyper' || rules === 'nackgammon'
      ? backgammonFenParts(setup)
      : chessVariantFenParts(rules)(setup, opts)),
    ...((rules === 'amazons' || rules === 'monster') && setup.lastMove ? [makeLastMove(rules)(setup.lastMove)] : []),
  ].join(' ');
};
