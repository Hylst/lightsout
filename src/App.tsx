import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "./utils/cn";

type GridSize = 3 | 4 | 5 | 6;
type Difficulty = "detente" | "standard" | "expert";
type GameMode = "aleatoire" | "quotidien";
type Board = boolean[][];

type CellPoint = {
  row: number;
  col: number;
};

type Particle = {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  color: string;
  size: number;
  life: number;
  shape: "square" | "bar" | "spark";
};

type RecordEntry = {
  moves: number;
  seconds: number;
  date: string;
};

type GameSetup = {
  board: Board;
  label: string;
  token: string;
  target: number;
};

type AudioEngine = {
  ctx: AudioContext;
  music: GainNode;
  sfx: GainNode;
  delay: DelayNode;
  drones: OscillatorNode[];
  lfo: OscillatorNode;
  arpeggioId: number;
};

const GRID_SIZES: GridSize[] = [3, 4, 5, 6];
const DIFFICULTY_ORDER: Difficulty[] = ["detente", "standard", "expert"];
const STORAGE_KEY = "hylst-lights-out-records-v2";

const DIFFICULTIES: Record<
  Difficulty,
  {
    label: string;
    description: string;
    presses: (size: GridSize) => number;
  }
> = {
  detente: {
    label: "Détente",
    description: "Grille courte pour apprendre les motifs.",
    presses: (size) => Math.max(3, size + 1),
  },
  standard: {
    label: "Standard",
    description: "Un vrai casse-tête, sans devenir cruel.",
    presses: (size) => Math.max(5, size * 2 + 1),
  },
  expert: {
    label: "Expert",
    description: "Beaucoup de lumières, peu de pardon.",
    presses: (size) => Math.max(7, Math.floor(size * size * 0.72)),
  },
};

const CONFETTI_COLORS = [
  "#facc15",
  "#fb7185",
  "#a78bfa",
  "#34d399",
  "#60a5fa",
  "#f472b6",
  "#22d3ee",
  "#fde68a",
];

function createEmptyBoard(size: GridSize): Board {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => false));
}

function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

function toIndex(row: number, col: number, size: number): number {
  return row * size + col;
}

function fromIndex(index: number, size: number): CellPoint {
  return { row: Math.floor(index / size), col: index % size };
}

function isInside(size: number, row: number, col: number): boolean {
  return row >= 0 && row < size && col >= 0 && col < size;
}

function isAffectedByPress(cell: CellPoint, press: CellPoint): boolean {
  const distance = Math.abs(cell.row - press.row) + Math.abs(cell.col - press.col);
  return distance <= 1;
}

function toggleNeighbors(board: Board, row: number, col: number): Board {
  const next = cloneBoard(board);
  const size = next.length;
  const points = [
    [row, col],
    [row - 1, col],
    [row + 1, col],
    [row, col - 1],
    [row, col + 1],
  ];

  for (const [r, c] of points) {
    if (isInside(size, r, c)) {
      next[r][c] = !next[r][c];
    }
  }

  return next;
}

function isSolved(board: Board): boolean {
  return board.every((row) => row.every((cell) => !cell));
}

function countLights(board: Board): number {
  return board.reduce(
    (total, row) => total + row.reduce((lineTotal, cell) => lineTotal + (cell ? 1 : 0), 0),
    0,
  );
}

function boardSignature(board: Board): string {
  return board.map((row) => row.map((cell) => (cell ? "1" : "0")).join("")).join("/");
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const rest = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${rest}`;
}

function todayKey(): string {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function solveLightsOut(board: Board): { presses: boolean[]; count: number } | null {
  const size = board.length;
  const variables = size * size;
  const matrix: number[][] = [];

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const line = Array.from({ length: variables + 1 }, () => 0);
      const affected = [
        [row, col],
        [row - 1, col],
        [row + 1, col],
        [row, col - 1],
        [row, col + 1],
      ];

      for (const [r, c] of affected) {
        if (isInside(size, r, c)) {
          line[toIndex(r, c, size)] = 1;
        }
      }

      line[variables] = board[row][col] ? 1 : 0;
      matrix.push(line);
    }
  }

  let rank = 0;
  const pivotColumns: number[] = [];

  for (let col = 0; col < variables; col += 1) {
    let pivot = -1;
    for (let row = rank; row < variables; row += 1) {
      if (matrix[row][col] === 1) {
        pivot = row;
        break;
      }
    }

    if (pivot === -1) continue;

    [matrix[rank], matrix[pivot]] = [matrix[pivot], matrix[rank]];

    for (let row = 0; row < variables; row += 1) {
      if (row !== rank && matrix[row][col] === 1) {
        for (let j = col; j <= variables; j += 1) {
          matrix[row][j] ^= matrix[rank][j];
        }
      }
    }

    pivotColumns[rank] = col;
    rank += 1;
  }

  for (let row = rank; row < variables; row += 1) {
    const hasCoefficient = matrix[row].slice(0, variables).some((value) => value === 1);
    if (!hasCoefficient && matrix[row][variables] === 1) {
      return null;
    }
  }

  const pivotSet = new Set(pivotColumns);
  const freeColumns = Array.from({ length: variables }, (_, index) => index).filter(
    (index) => !pivotSet.has(index),
  );

  let bestPresses: boolean[] | null = null;
  let bestCount = Number.POSITIVE_INFINITY;
  const combinations = freeColumns.length <= 18 ? 2 ** freeColumns.length : 1;

  for (let mask = 0; mask < combinations; mask += 1) {
    const candidate = Array.from({ length: variables }, () => 0);

    for (let i = 0; i < freeColumns.length; i += 1) {
      candidate[freeColumns[i]] = freeColumns.length <= 18 ? (mask >> i) & 1 : 0;
    }

    for (let row = rank - 1; row >= 0; row -= 1) {
      let value = matrix[row][variables];
      for (const freeCol of freeColumns) {
        if (matrix[row][freeCol] === 1 && candidate[freeCol] === 1) {
          value ^= 1;
        }
      }
      candidate[pivotColumns[row]] = value;
    }

    const count = candidate.reduce((total, value) => total + value, 0);
    if (count < bestCount) {
      bestCount = count;
      bestPresses = candidate.map((value) => value === 1);
    }
  }

  return bestPresses ? { presses: bestPresses, count: bestCount } : null;
}

function generatePuzzle(size: GridSize, difficulty: Difficulty, rng: () => number): Board {
  const total = size * size;
  const desiredPresses = Math.min(total - 1, DIFFICULTIES[difficulty].presses(size));

  for (let attempt = 0; attempt < 120; attempt += 1) {
    let board = createEmptyBoard(size);
    const used = new Set<number>();
    const adjustedTarget = Math.min(total - 1, desiredPresses + (attempt % 3));

    while (used.size < adjustedTarget) {
      used.add(Math.floor(rng() * total));
    }

    for (const index of used) {
      const point = fromIndex(index, size);
      board = toggleNeighbors(board, point.row, point.col);
    }

    const solution = solveLightsOut(board);
    if (!isSolved(board) && solution && solution.count > 0) {
      return board;
    }
  }

  return toggleNeighbors(createEmptyBoard(size), 0, 0);
}

function createGame(size: GridSize, difficulty: Difficulty, mode: GameMode): GameSetup {
  const daily = todayKey();
  const seed =
    mode === "quotidien"
      ? hashString(`${daily}-${size}-${difficulty}-hylst-geoffroy`)
      : Math.floor(Math.random() * 2 ** 32);
  const board = generatePuzzle(size, difficulty, mulberry32(seed));
  const solution = solveLightsOut(board);
  const token = seed.toString(16).toUpperCase().padStart(8, "0").slice(0, 6);

  return {
    board,
    label: mode === "quotidien" ? `Défi du jour ${daily}` : `Grille ${token}`,
    token,
    target: solution?.count ?? DIFFICULTIES[difficulty].presses(size),
  };
}

function loadRecords(): Record<string, RecordEntry> {
  if (typeof window === "undefined") return {};

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, RecordEntry>) : {};
  } catch {
    return {};
  }
}

function saveRecords(records: Record<string, RecordEntry>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Les scores restent jouables même si le stockage local est indisponible.
  }
}

function recordKey(size: GridSize, difficulty: Difficulty, mode: GameMode): string {
  return `${mode}-${size}-${difficulty}`;
}

function isBetterRecord(next: RecordEntry, previous?: RecordEntry): boolean {
  if (!previous) return true;
  if (next.moves !== previous.moves) return next.moves < previous.moves;
  return next.seconds < previous.seconds;
}

function useGameAudio() {
  const engineRef = useRef<AudioEngine | null>(null);
  const enabledRef = useRef(false);
  const [enabled, setEnabled] = useState(false);

  function playTone(
    engine: AudioEngine,
    frequency: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
    destination: "sfx" | "music" = "sfx",
  ) {
    const ctx = engine.ctx;
    const start = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.985, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    oscillator.connect(gain);
    gain.connect(destination === "music" ? engine.music : engine.sfx);

    if (destination === "music") {
      gain.connect(engine.delay);
    }

    oscillator.start(start);
    oscillator.stop(start + duration + 0.05);
  }

  function playNoise(engine: AudioEngine, duration: number, volume: number, delay = 0) {
    const ctx = engine.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i += 1) {
      const decay = 1 - i / length;
      data[i] = (Math.random() * 2 - 1) * decay * decay;
    }

    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const start = ctx.currentTime + delay;

    source.buffer = buffer;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1700, start);
    filter.Q.value = 2.6;
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(gain).connect(engine.sfx);
    source.start(start);
    source.stop(start + duration + 0.02);
  }

  function ensureAudio(): AudioEngine | null {
    if (typeof window === "undefined") return null;

    if (engineRef.current) {
      if (engineRef.current.ctx.state === "suspended") {
        void engineRef.current.ctx.resume();
      }
      return engineRef.current;
    }

    const audioWindow = window as Window &
      typeof globalThis & { webkitAudioContext?: typeof AudioContext };
    const AudioContextConstructor = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
    if (!AudioContextConstructor) return null;

    const ctx = new AudioContextConstructor();
    const compressor = ctx.createDynamicsCompressor();
    const master = ctx.createGain();
    const music = ctx.createGain();
    const sfx = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const delay = ctx.createDelay(2);
    const feedback = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    const drones: OscillatorNode[] = [];

    master.gain.value = 0.92;
    music.gain.value = 0.0001;
    sfx.gain.value = 0.0001;
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.2;

    music.connect(master);
    sfx.connect(master);
    master.connect(compressor).connect(ctx.destination);

    filter.type = "lowpass";
    filter.frequency.value = 760;
    filter.Q.value = 0.85;
    filter.connect(music);

    delay.delayTime.value = 0.34;
    feedback.gain.value = 0.18;
    delay.connect(feedback).connect(delay);
    delay.connect(music);

    lfo.type = "sine";
    lfo.frequency.value = 0.045;
    lfoDepth.gain.value = 230;
    lfo.connect(lfoDepth).connect(filter.frequency);
    lfo.start();

    const droneNotes = [65.41, 98, 130.81];
    droneNotes.forEach((note, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = index === 1 ? "triangle" : "sine";
      oscillator.frequency.value = note;
      oscillator.detune.value = index * 4 - 3;
      gain.gain.value = 0.025 + index * 0.006;
      oscillator.connect(gain).connect(filter);
      oscillator.start();
      drones.push(oscillator);
    });

    const engine: AudioEngine = {
      ctx,
      music,
      sfx,
      delay,
      drones,
      lfo,
      arpeggioId: 0,
    };

    const arpeggio = [196, 246.94, 293.66, 392, 329.63, 246.94, 220, 293.66];
    let step = 0;
    engine.arpeggioId = window.setInterval(() => {
      if (!enabledRef.current) return;
      const octave = step % 8 === 3 ? 2 : 1;
      playTone(engine, arpeggio[step % arpeggio.length] * octave, 1.12, "sine", 0.025, 0, "music");
      step += 1;
    }, 920);

    engineRef.current = engine;
    void ctx.resume();
    return engine;
  }

  function setAudioEnabled(next: boolean) {
    const engine = ensureAudio();
    if (!engine) return;

    enabledRef.current = next;
    setEnabled(next);
    const time = engine.ctx.currentTime;
    engine.music.gain.cancelScheduledValues(time);
    engine.sfx.gain.cancelScheduledValues(time);
    engine.music.gain.setTargetAtTime(next ? 0.16 : 0.0001, time, next ? 0.55 : 0.25);
    engine.sfx.gain.setTargetAtTime(next ? 0.78 : 0.0001, time, 0.04);

    if (next) {
      playTone(engine, 392, 0.16, "triangle", 0.08);
      playTone(engine, 587.33, 0.2, "sine", 0.06, 0.08);
      playTone(engine, 783.99, 0.28, "sine", 0.045, 0.17);
    }
  }

  function toggleAudio() {
    setAudioEnabled(!enabledRef.current);
  }

  function withEnabledAudio(callback: (engine: AudioEngine) => void) {
    if (!enabledRef.current) return;
    const engine = ensureAudio();
    if (engine) callback(engine);
  }

  function playPress(turningOn: boolean) {
    withEnabledAudio((engine) => {
      playNoise(engine, 0.045, 0.035);
      playTone(engine, turningOn ? 470 : 220, 0.105, turningOn ? "triangle" : "sawtooth", 0.065);
      playTone(engine, turningOn ? 705 : 165, 0.14, "sine", 0.032, 0.026);
    });
  }

  function playNew() {
    withEnabledAudio((engine) => {
      playTone(engine, 293.66, 0.12, "triangle", 0.065);
      playTone(engine, 392, 0.14, "triangle", 0.055, 0.08);
      playTone(engine, 523.25, 0.18, "sine", 0.05, 0.17);
    });
  }

  function playUndo() {
    withEnabledAudio((engine) => {
      playTone(engine, 220, 0.11, "sine", 0.052);
      playTone(engine, 146.83, 0.12, "triangle", 0.035, 0.07);
    });
  }

  function playHint() {
    withEnabledAudio((engine) => {
      playTone(engine, 880, 0.18, "sine", 0.045);
      playTone(engine, 1174.66, 0.24, "triangle", 0.035, 0.1);
    });
  }

  function playWin() {
    withEnabledAudio((engine) => {
      [392, 493.88, 587.33, 783.99, 987.77, 1174.66].forEach((note, index) => {
        playTone(engine, note, 0.28 + index * 0.02, "sine", 0.07, index * 0.085);
      });
      playNoise(engine, 0.4, 0.04, 0.05);
    });
  }

  useEffect(() => {
    return () => {
      const engine = engineRef.current;
      if (!engine) return;

      window.clearInterval(engine.arpeggioId);
      [...engine.drones, engine.lfo].forEach((oscillator) => {
        try {
          oscillator.stop();
        } catch {
          // L'oscillateur peut déjà être arrêté par le navigateur.
        }
      });
      void engine.ctx.close();
    };
  }, []);

  return {
    enabled,
    toggleAudio,
    playPress,
    playNew,
    playUndo,
    playHint,
    playWin,
  };
}

function Confetti({ particles }: { particles: Particle[] }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {particles.map((particle) => (
        <span
          key={particle.id}
          className={cn(
            "absolute block",
            particle.shape === "spark" ? "rounded-full" : "rounded-[3px]",
          )}
          style={{
            left: particle.x,
            top: particle.y,
            width: particle.shape === "bar" ? particle.size * 0.45 : particle.size,
            height: particle.shape === "bar" ? particle.size * 1.8 : particle.size,
            background: particle.color,
            transform: `rotate(${particle.rot}deg)`,
            opacity: Math.max(0, Math.min(1, particle.life)),
            boxShadow: `0 0 12px ${particle.color}`,
          }}
        />
      ))}
    </div>
  );
}

function IconButton({
  children,
  onClick,
  disabled,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "neutral" | "gold" | "cyan";
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "group relative inline-flex items-center justify-center gap-2 overflow-hidden rounded-2xl border px-4 py-3 text-sm font-semibold transition duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/80 disabled:cursor-not-allowed disabled:opacity-40",
        tone === "gold" &&
          "border-amber-300/70 bg-amber-300 text-slate-950 shadow-[0_0_26px_rgba(250,204,21,0.35)] hover:bg-amber-200",
        tone === "cyan" &&
          "border-cyan-300/40 bg-cyan-300/10 text-cyan-100 shadow-[0_0_26px_rgba(34,211,238,0.16)] hover:border-cyan-200/70 hover:bg-cyan-300/16",
        tone === "neutral" &&
          "border-white/10 bg-white/[0.055] text-slate-100 hover:border-white/25 hover:bg-white/[0.095]",
      )}
    >
      <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition duration-700 group-hover:translate-x-full" />
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </button>
  );
}

function StatTile({ label, value, detail }: { label: string; value: ReactNode; detail?: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.055] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-200/60 to-transparent" />
      <div className="text-[0.62rem] font-bold uppercase tracking-[0.22em] text-slate-400">
        {label}
      </div>
      <div className="mt-1 text-2xl font-black tabular-nums tracking-tight text-white">
        {value}
      </div>
      {detail && <div className="mt-1 text-xs text-slate-400">{detail}</div>}
    </div>
  );
}

function LightCell({
  on,
  row,
  col,
  size,
  preview,
  affected,
  hint,
  solved,
  pressKey,
  onClick,
  onHover,
}: {
  on: boolean;
  row: number;
  col: number;
  size: GridSize;
  preview: boolean;
  affected: boolean;
  hint: boolean;
  solved: boolean;
  pressKey: number;
  onClick: () => void;
  onHover: (point: CellPoint | null) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHover({ row, col })}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover({ row, col })}
      onBlur={() => onHover(null)}
      aria-label={`Lumière ${on ? "allumée" : "éteinte"}, ligne ${row + 1}, colonne ${col + 1}`}
      className={cn(
        "group relative isolate aspect-square w-full overflow-hidden rounded-[1.15rem] border outline-none transition duration-300 focus-visible:ring-2 focus-visible:ring-amber-100/90 active:scale-95",
        on
          ? "border-amber-100/70 bg-amber-300 shadow-[0_0_26px_rgba(250,204,21,0.74),inset_0_0_18px_rgba(255,255,255,0.36)]"
          : "border-slate-600/60 bg-slate-950 shadow-[inset_0_7px_18px_rgba(0,0,0,0.78),0_10px_22px_rgba(0,0,0,0.35)] hover:border-slate-400/60",
        preview && !solved && "translate-y-[-2px] border-cyan-200/80 ring-2 ring-cyan-300/35",
        hint && "ring-2 ring-fuchsia-300/95 ring-offset-2 ring-offset-slate-950",
        solved && "cursor-default",
      )}
      style={
        {
          animation: "tileIn 520ms cubic-bezier(.2,.8,.2,1) both",
          animationDelay: `${(row * size + col) * 28}ms`,
        } as CSSProperties
      }
    >
      {on && (
        <span className="absolute -inset-4 -z-10 rounded-full bg-amber-200/80 blur-xl transition duration-300 group-hover:bg-amber-100" />
      )}

      {preview && !solved && (
        <span className="absolute -inset-5 -z-10 animate-[previewHalo_1.1s_ease-in-out_infinite] rounded-full bg-cyan-300/40 blur-xl" />
      )}

      {affected && (
        <span
          key={pressKey}
          className="pointer-events-none absolute -inset-2 z-20 rounded-[1.45rem] border border-cyan-100/90 animate-[impactRing_620ms_ease-out_both]"
        />
      )}

      {hint && (
        <span className="pointer-events-none absolute inset-0 z-20 animate-[hintPulse_1.1s_ease-in-out_infinite] rounded-[1.15rem] bg-fuchsia-300/18" />
      )}

      <span
        className={cn(
          "absolute inset-0 rounded-[1.15rem] transition duration-300",
          on
            ? "bg-[radial-gradient(circle_at_28%_22%,rgba(255,255,255,0.98),rgba(255,255,255,0.26)_16%,rgba(250,204,21,0.92)_42%,rgba(217,119,6,0.88)_100%)]"
            : "bg-[radial-gradient(circle_at_30%_20%,rgba(148,163,184,0.22),rgba(30,41,59,0.74)_38%,rgba(2,6,23,0.98)_100%)]",
        )}
      />

      <span className="absolute inset-[13%] rounded-[0.85rem] border border-white/10 bg-white/[0.02] shadow-[inset_0_1px_8px_rgba(255,255,255,0.07)]" />
      <span
        className={cn(
          "absolute left-[18%] top-[16%] h-[16%] w-[16%] rounded-full transition duration-300",
          on ? "bg-white/95 shadow-[0_0_20px_rgba(255,255,255,0.95)]" : "bg-slate-500/18",
        )}
      />
      <span className="absolute inset-0 rounded-[1.15rem] bg-gradient-to-b from-white/15 via-transparent to-black/35" />
      <span className="absolute inset-0 rounded-[1.15rem] ring-1 ring-inset ring-white/10" />
    </button>
  );
}

function BoardPanel({
  board,
  size,
  solved,
  lastPress,
  hovered,
  hintCell,
  pressKey,
  onCellClick,
  onHover,
}: {
  board: Board;
  size: GridSize;
  solved: boolean;
  lastPress: CellPoint | null;
  hovered: CellPoint | null;
  hintCell: CellPoint | null;
  pressKey: number;
  onCellClick: (row: number, col: number) => void;
  onHover: (point: CellPoint | null) => void;
}) {
  return (
    <div className="relative mx-auto w-full max-w-[min(86vw,560px)]">
      <div className="absolute -inset-12 rounded-full bg-amber-300/15 blur-3xl animate-[orbBreathe_4.8s_ease-in-out_infinite]" />
      <div className="absolute -inset-8 rounded-full bg-cyan-300/10 blur-3xl animate-[orbBreathe_6.2s_ease-in-out_infinite_reverse]" />

      <div
        className={cn(
          "relative overflow-hidden rounded-[2rem] border border-white/12 bg-slate-950/82 p-4 shadow-[0_34px_90px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl sm:p-5",
          solved && "border-amber-200/70 shadow-[0_0_80px_rgba(250,204,21,0.3),0_34px_90px_rgba(0,0,0,0.55)]",
        )}
      >
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.12),transparent_28%,transparent_65%,rgba(34,211,238,0.08))]" />
        <div className="pointer-events-none absolute inset-0 opacity-40 [background-image:linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] [background-size:24px_24px]" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-36 animate-[scanLine_4.8s_linear_infinite] bg-gradient-to-b from-cyan-200/12 to-transparent" />

        <div
          className="relative grid gap-2.5 sm:gap-3"
          style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
        >
          {board.map((row, r) =>
            row.map((cell, c) => {
              const point = { row: r, col: c };
              const affected = Boolean(lastPress && isAffectedByPress(point, lastPress));
              const preview = Boolean(hovered && isAffectedByPress(point, hovered));
              const hint = Boolean(hintCell && hintCell.row === r && hintCell.col === c);

              return (
                <LightCell
                  key={`${r}-${c}`}
                  on={cell}
                  row={r}
                  col={c}
                  size={size}
                  preview={preview}
                  affected={affected}
                  hint={hint}
                  solved={solved}
                  pressKey={pressKey}
                  onClick={() => onCellClick(r, c)}
                  onHover={onHover}
                />
              );
            }),
          )}
        </div>

        {solved && (
          <div className="pointer-events-none absolute inset-0 animate-[victoryWash_1.6s_ease-out_both] bg-[radial-gradient(circle_at_center,rgba(250,204,21,0.28),transparent_58%)]" />
        )}
      </div>
    </div>
  );
}

export default function App() {
  const initialSetupRef = useRef<GameSetup | null>(null);
  if (!initialSetupRef.current) {
    initialSetupRef.current = createGame(4, "standard", "aleatoire");
  }

  const audio = useGameAudio();
  const particleIdRef = useRef(0);
  const recordSavedRef = useRef(false);

  const [size, setSize] = useState<GridSize>(4);
  const [difficulty, setDifficulty] = useState<Difficulty>("standard");
  const [mode, setMode] = useState<GameMode>("aleatoire");
  const [board, setBoard] = useState<Board>(() => cloneBoard(initialSetupRef.current!.board));
  const [initialBoard, setInitialBoard] = useState<Board>(() =>
    cloneBoard(initialSetupRef.current!.board),
  );
  const [setupLabel, setSetupLabel] = useState(initialSetupRef.current.label);
  const [setupToken, setSetupToken] = useState(initialSetupRef.current.token);
  const [target, setTarget] = useState(initialSetupRef.current.target);
  const [moves, setMoves] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [history, setHistory] = useState<Board[]>([]);
  const [solved, setSolved] = useState(false);
  const [hovered, setHovered] = useState<CellPoint | null>(null);
  const [lastPress, setLastPress] = useState<CellPoint | null>(null);
  const [pressKey, setPressKey] = useState(0);
  const [hintCell, setHintCell] = useState<CellPoint | null>(null);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [records, setRecords] = useState<Record<string, RecordEntry>>(() => loadRecords());
  const [newRecord, setNewRecord] = useState(false);

  const signature = boardSignature(board);
  const solution = useMemo(() => solveLightsOut(board), [signature]);
  const lightsOn = countLights(board);
  const totalLights = size * size;
  const progress = Math.round(((totalLights - lightsOn) / totalLights) * 100);
  const currentRecordKey = recordKey(size, difficulty, mode);
  const bestRecord = records[currentRecordKey];
  const remainingPresses = solution?.count ?? 0;
  const gameActive = moves > 0 && !solved;

  function resetTransientState() {
    setMoves(0);
    setSeconds(0);
    setHistory([]);
    setSolved(false);
    setHovered(null);
    setLastPress(null);
    setPressKey((key) => key + 1);
    setHintCell(null);
    setParticles([]);
    setNewRecord(false);
    recordSavedRef.current = false;
  }

  function applySetup(nextSize: GridSize, nextDifficulty: Difficulty, nextMode: GameMode) {
    const setup = createGame(nextSize, nextDifficulty, nextMode);
    setSize(nextSize);
    setDifficulty(nextDifficulty);
    setMode(nextMode);
    setBoard(cloneBoard(setup.board));
    setInitialBoard(cloneBoard(setup.board));
    setSetupLabel(setup.label);
    setSetupToken(setup.token);
    setTarget(setup.target);
    resetTransientState();
    audio.playNew();
  }

  function restartSamePuzzle() {
    setBoard(cloneBoard(initialBoard));
    resetTransientState();
    audio.playNew();
  }

  function undoMove() {
    if (history.length === 0 || solved) return;

    const previous = history[history.length - 1];
    const nextMoves = Math.max(0, moves - 1);
    setBoard(cloneBoard(previous));
    setHistory((items) => items.slice(0, -1));
    setMoves(nextMoves);
    if (nextMoves === 0) setSeconds(0);
    setHintCell(null);
    setLastPress(null);
    setPressKey((key) => key + 1);
    audio.playUndo();
  }

  function showHint() {
    if (!solution || solution.count === 0 || solved) return;

    const index = solution.presses.findIndex(Boolean);
    if (index === -1) return;

    setHintCell(fromIndex(index, size));
    setHovered(null);
    audio.playHint();
  }

  function fireConfetti() {
    const burst = (x: number, y: number, count: number, speed: number) => {
      const particlesToAdd: Particle[] = [];
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const velocity = speed * (0.55 + Math.random() * 0.95);
        particleIdRef.current += 1;
        particlesToAdd.push({
          id: particleIdRef.current,
          x,
          y,
          vx: Math.cos(angle) * velocity,
          vy: Math.sin(angle) * velocity - 3,
          rot: Math.random() * 360,
          vr: (Math.random() - 0.5) * 18,
          color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
          size: 5 + Math.random() * 9,
          life: 1,
          shape: Math.random() > 0.72 ? "bar" : Math.random() > 0.45 ? "spark" : "square",
        });
      }
      return particlesToAdd;
    };

    setParticles([
      ...burst(window.innerWidth * 0.5, window.innerHeight * 0.46, 90, 8.8),
      ...burst(window.innerWidth * 0.18, window.innerHeight * 0.72, 36, 7.2),
      ...burst(window.innerWidth * 0.82, window.innerHeight * 0.72, 36, 7.2),
      ...burst(window.innerWidth * 0.5, window.innerHeight * 0.14, 30, 6.6),
    ]);
  }

  function handleCellClick(row: number, col: number) {
    if (solved) return;

    const wasOn = board[row][col];
    setHistory((items) => [...items, cloneBoard(board)].slice(-60));
    setBoard(toggleNeighbors(board, row, col));
    setMoves((value) => value + 1);
    setHintCell(null);
    setLastPress({ row, col });
    setPressKey((key) => key + 1);
    audio.playPress(!wasOn);
  }

  useEffect(() => {
    if (!gameActive) return;

    const interval = window.setInterval(() => {
      setSeconds((value) => value + 1);
    }, 1000);

    return () => window.clearInterval(interval);
  }, [gameActive]);

  useEffect(() => {
    if (moves > 0 && !solved && isSolved(board)) {
      setSolved(true);
      setHintCell(null);
      setHovered(null);
      fireConfetti();
      audio.playWin();
    }
  }, [signature, moves, solved]);

  useEffect(() => {
    if (!solved || moves === 0 || recordSavedRef.current) return;

    const entry: RecordEntry = {
      moves,
      seconds,
      date: new Date().toLocaleDateString("fr-FR"),
    };

    if (isBetterRecord(entry, bestRecord)) {
      const updated = { ...records, [currentRecordKey]: entry };
      setRecords(updated);
      saveRecords(updated);
      setNewRecord(true);
    }

    recordSavedRef.current = true;
  }, [solved, moves, seconds, currentRecordKey, bestRecord, records]);

  useEffect(() => {
    if (particles.length === 0) return;

    let frame = 0;
    let last = performance.now();
    let current = particles;

    const tick = (now: number) => {
      const delta = Math.min(0.05, (now - last) / 1000);
      last = now;
      current = current
        .map((particle) => ({
          ...particle,
          x: particle.x + particle.vx * delta * 60,
          y: particle.y + particle.vy * delta * 60,
          vy: particle.vy + 19 * delta,
          vx: particle.vx * (1 - 0.42 * delta),
          rot: particle.rot + particle.vr * delta * 60,
          life: particle.life - delta * 0.56,
        }))
        .filter((particle) => particle.life > 0 && particle.y < window.innerHeight + 80);

      setParticles(current);
      if (current.length > 0) {
        frame = requestAnimationFrame(tick);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [particles.length > 0]);

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#02040d] text-slate-100 selection:bg-amber-300 selection:text-slate-950">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_-10%,rgba(250,204,21,0.24),transparent_34%),radial-gradient(circle_at_14%_24%,rgba(34,211,238,0.17),transparent_28%),radial-gradient(circle_at_82%_18%,rgba(168,85,247,0.17),transparent_30%),linear-gradient(180deg,#06101f_0%,#02040d_58%,#010207_100%)]" />
      <div className="pointer-events-none absolute inset-0 opacity-[0.28] [background-image:linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] [background-size:42px_42px] [mask-image:radial-gradient(circle_at_center,black,transparent_78%)]" />
      <div className="pointer-events-none absolute left-1/2 top-0 h-[140vh] w-px -translate-x-1/2 animate-[beamDrift_8s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-cyan-200/20 to-transparent" />
      <div className="pointer-events-none absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl animate-[floatSlow_9s_ease-in-out_infinite]" />
      <div className="pointer-events-none absolute -right-32 bottom-10 h-[32rem] w-[32rem] rounded-full bg-amber-300/10 blur-3xl animate-[floatSlow_11s_ease-in-out_infinite_reverse]" />

      {particles.length > 0 && <Confetti particles={particles} />}

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-6 sm:px-6 lg:px-8">
        <header className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl border border-amber-100/35 bg-[radial-gradient(circle_at_35%_28%,#fff7ad,#facc15_44%,#b45309_100%)] shadow-[0_0_42px_rgba(250,204,21,0.48)]">
              <span className="absolute -inset-4 animate-[logoPulse_2.8s_ease-in-out_infinite] rounded-full bg-amber-300/20 blur-2xl" />
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="relative h-8 w-8 text-slate-950 drop-shadow"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 2v4" />
                <path d="M12 18v4" />
                <path d="M4.93 4.93l2.83 2.83" />
                <path d="M16.24 16.24l2.83 2.83" />
                <path d="M2 12h4" />
                <path d="M18 12h4" />
                <circle cx="12" cy="12" r="4" />
              </svg>
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-[0.34em] text-cyan-200/80">
                Créateur : Geoffroy Streit (Hylst) avec l'aide d'une IA
              </div>
              <h1 className="mt-1 text-4xl font-black tracking-[-0.05em] text-white sm:text-6xl">
                Éteins <span className="text-amber-300 drop-shadow-[0_0_18px_rgba(250,204,21,0.72)]">Tout</span>
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300 sm:text-base">
                Éteins toutes les lumières. Chaque pression inverse une case et ses quatre voisines directes.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-pressed={audio.enabled}
              onClick={audio.toggleAudio}
              className={cn(
                "relative overflow-hidden rounded-2xl border px-4 py-3 text-sm font-bold transition duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200/80",
                audio.enabled
                  ? "border-cyan-200/70 bg-cyan-300/15 text-cyan-100 shadow-[0_0_30px_rgba(34,211,238,0.22)]"
                  : "border-white/10 bg-white/[0.055] text-slate-200 hover:border-white/25 hover:bg-white/[0.09]",
              )}
            >
              <span className="relative z-10 flex items-center gap-3">
                <span className="flex h-5 items-end gap-0.5">
                  {[0, 1, 2, 3].map((bar) => (
                    <span
                      key={bar}
                      className={cn(
                        "w-1 rounded-full bg-current opacity-80",
                        audio.enabled && "animate-[equalizer_900ms_ease-in-out_infinite]",
                      )}
                      style={{ height: 7 + bar * 3, animationDelay: `${bar * 110}ms` }}
                    />
                  ))}
                </span>
                {audio.enabled ? "Son activé" : "Activer le son"}
              </span>
            </button>

            <IconButton onClick={() => applySetup(size, difficulty, "aleatoire")} tone="gold">
              Nouveau puzzle
            </IconButton>
          </div>
        </header>

        <main className="grid flex-1 items-center gap-6 xl:grid-cols-[310px_minmax(0,1fr)_310px]">
          <aside className="order-2 space-y-4 xl:order-1">
            <section className="rounded-[1.7rem] border border-white/10 bg-white/[0.055] p-4 shadow-[0_20px_60px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.07)] backdrop-blur-xl">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-black uppercase tracking-[0.22em] text-slate-300">
                    Configuration
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    Taille, difficulté et mode de génération.
                  </p>
                </div>
                <span className="rounded-full border border-amber-200/30 bg-amber-200/10 px-2.5 py-1 text-xs font-bold text-amber-200">
                  {setupToken}
                </span>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-slate-400">
                    Taille
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {GRID_SIZES.map((gridSize) => (
                      <button
                        key={gridSize}
                        type="button"
                        onClick={() => applySetup(gridSize, difficulty, mode)}
                        className={cn(
                          "rounded-2xl border px-3 py-3 text-sm font-black transition duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/80",
                          size === gridSize
                            ? "border-amber-200/70 bg-amber-300 text-slate-950 shadow-[0_0_24px_rgba(250,204,21,0.28)]"
                            : "border-white/10 bg-slate-950/40 text-slate-300 hover:border-white/25 hover:text-white",
                        )}
                      >
                        {gridSize}x{gridSize}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-slate-400">
                    Difficulté
                  </div>
                  <div className="space-y-2">
                    {DIFFICULTY_ORDER.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => applySetup(size, item, mode)}
                        className={cn(
                          "w-full rounded-2xl border p-3 text-left transition duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/80",
                          difficulty === item
                            ? "border-cyan-200/55 bg-cyan-300/12 shadow-[0_0_24px_rgba(34,211,238,0.16)]"
                            : "border-white/10 bg-slate-950/35 hover:border-white/25 hover:bg-white/[0.08]",
                        )}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-bold text-white">{DIFFICULTIES[item].label}</span>
                          <span className="text-xs font-bold text-amber-200">
                            {DIFFICULTIES[item].presses(size)} pressions
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-slate-400">
                          {DIFFICULTIES[item].description}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <IconButton onClick={() => applySetup(size, difficulty, "quotidien")} tone="cyan">
                    Défi du jour
                  </IconButton>
                  <IconButton onClick={restartSamePuzzle}>Recommencer</IconButton>
                </div>
              </div>
            </section>

            <section className="rounded-[1.7rem] border border-white/10 bg-slate-950/50 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
              <h2 className="text-sm font-black uppercase tracking-[0.22em] text-slate-300">
                Règle
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">
                Clique une lumière pour inverser son état, puis celui du haut, du bas, de gauche et de droite. La victoire arrive quand tout est éteint.
              </p>
            </section>
          </aside>

          <section className="order-1 flex flex-col items-center xl:order-2">
            <div className="mb-4 flex w-full max-w-[560px] flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.28em] text-cyan-200/80">
                  {mode === "quotidien" ? "Mode quotidien" : "Mode aléatoire"}
                </div>
                <h2 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">
                  {setupLabel}
                </h2>
              </div>
              <div className="text-left text-xs leading-5 text-slate-400 sm:text-right">
                Objectif conseillé : <span className="font-bold text-amber-200">{target}</span> pressions
                <br />
                Restant estimé : <span className="font-bold text-cyan-200">{remainingPresses}</span>
              </div>
            </div>

            <BoardPanel
              board={board}
              size={size}
              solved={solved}
              lastPress={lastPress}
              hovered={hovered}
              hintCell={hintCell}
              pressKey={pressKey}
              onCellClick={handleCellClick}
              onHover={setHovered}
            />

            <div className="mt-5 flex w-full max-w-[560px] flex-wrap justify-center gap-3">
              <IconButton onClick={undoMove} disabled={history.length === 0 || solved}>
                Annuler
              </IconButton>
              <IconButton onClick={showHint} disabled={solved || !solution || solution.count === 0} tone="cyan">
                Indice
              </IconButton>
              <IconButton onClick={() => applySetup(size, difficulty, "aleatoire")} tone="gold">
                Nouvelle grille
              </IconButton>
            </div>

            <div className="mt-4 h-2 w-full max-w-[560px] overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-amber-200 to-amber-400 transition-all duration-500"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 text-center text-xs text-slate-400">
              Progression : {progress}% des lumières sont éteintes.
            </p>
          </section>

          <aside className="order-3 space-y-4">
            <section className="grid grid-cols-2 gap-3">
              <StatTile label="Coups" value={moves} detail="pressions jouées" />
              <StatTile label="Temps" value={formatTime(seconds)} detail="chrono actif" />
              <StatTile label="Allumées" value={lightsOn} detail={`sur ${totalLights}`} />
              <StatTile label="Restant" value={remainingPresses} detail="indice solveur" />
            </section>

            <section className="rounded-[1.7rem] border border-white/10 bg-white/[0.055] p-4 shadow-[0_20px_60px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.07)] backdrop-blur-xl">
              <h2 className="text-sm font-black uppercase tracking-[0.22em] text-slate-300">
                Meilleur score
              </h2>
              {bestRecord ? (
                <div className="mt-3 rounded-2xl border border-amber-200/25 bg-amber-200/10 p-4">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <div className="text-3xl font-black text-amber-200">{bestRecord.moves}</div>
                      <div className="text-xs uppercase tracking-[0.2em] text-slate-400">coups</div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold text-white">{formatTime(bestRecord.seconds)}</div>
                      <div className="text-xs text-slate-400">{bestRecord.date}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-3 rounded-2xl border border-white/10 bg-slate-950/35 p-4 text-sm leading-6 text-slate-400">
                  Aucun record pour cette combinaison. Termine la grille pour l'inscrire.
                </p>
              )}
            </section>

            <section className="rounded-[1.7rem] border border-white/10 bg-slate-950/55 p-4 backdrop-blur-xl">
              <h2 className="text-sm font-black uppercase tracking-[0.22em] text-slate-300">
                Système audio
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">
                La musique d'ambiance et les effets sonores sont synthétisés dans le navigateur. Clique sur "Activer le son" pour lancer l'audio.
              </p>
            </section>
          </aside>
        </main>

        <footer className="mt-7 flex flex-col items-center justify-between gap-3 border-t border-white/10 pt-5 text-xs text-slate-500 sm:flex-row">
          <span>Application créée par Geoffroy Streit (Hylst) avec l'aide d'une IA. Graphismes générés par IA.</span>
          <span>React, Vite, Tailwind CSS et Web Audio API.</span>
        </footer>
      </div>

      {solved && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4">
          <div className="animate-[victoryCard_650ms_cubic-bezier(.2,.9,.2,1)_both] rounded-[1.4rem] border border-amber-100/70 bg-slate-950/88 px-5 py-4 text-center shadow-[0_0_60px_rgba(250,204,21,0.34)] backdrop-blur-xl">
            <div className="text-xs font-black uppercase tracking-[0.28em] text-amber-200">
              Victoire
            </div>
            <div className="mt-1 text-lg font-black text-white">
              Grille résolue en {moves} coups et {formatTime(seconds)}
            </div>
            {newRecord && <div className="mt-1 text-sm font-bold text-cyan-200">Nouveau meilleur score.</div>}
          </div>
        </div>
      )}

      <style>{`
        @keyframes tileIn {
          from { opacity: 0; transform: translateY(16px) scale(0.9); filter: blur(7px); }
          to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
        }

        @keyframes previewHalo {
          0%, 100% { opacity: 0.35; transform: scale(0.92); }
          50% { opacity: 0.9; transform: scale(1.12); }
        }

        @keyframes impactRing {
          0% { opacity: 0.95; transform: scale(0.78); }
          75% { opacity: 0.18; transform: scale(1.26); }
          100% { opacity: 0; transform: scale(1.38); }
        }

        @keyframes hintPulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(240,171,252,0.28), inset 0 0 24px rgba(240,171,252,0.18); }
          50% { box-shadow: 0 0 0 10px rgba(240,171,252,0), inset 0 0 34px rgba(240,171,252,0.32); }
        }

        @keyframes scanLine {
          from { transform: translateY(-120%); }
          to { transform: translateY(520%); }
        }

        @keyframes orbBreathe {
          0%, 100% { opacity: 0.55; transform: scale(0.94); }
          50% { opacity: 1; transform: scale(1.06); }
        }

        @keyframes logoPulse {
          0%, 100% { opacity: 0.42; transform: scale(0.95); }
          50% { opacity: 0.9; transform: scale(1.12); }
        }

        @keyframes beamDrift {
          0%, 100% { transform: translateX(-34vw) rotate(10deg); opacity: 0.25; }
          50% { transform: translateX(34vw) rotate(-8deg); opacity: 0.6; }
        }

        @keyframes floatSlow {
          0%, 100% { transform: translate3d(0,0,0) scale(1); }
          50% { transform: translate3d(26px,-22px,0) scale(1.06); }
        }

        @keyframes victoryWash {
          0% { opacity: 0; transform: scale(0.6); }
          45% { opacity: 1; }
          100% { opacity: 0.36; transform: scale(1.25); }
        }

        @keyframes victoryCard {
          from { opacity: 0; transform: translateY(-18px) scale(0.86); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }

        @keyframes equalizer {
          0%, 100% { transform: scaleY(0.45); }
          50% { transform: scaleY(1.2); }
        }
      `}</style>
    </div>
  );
}