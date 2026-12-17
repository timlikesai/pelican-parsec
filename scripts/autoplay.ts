/**
 * Pelican Parsec autoplay CLI.
 *
 * Usage:
 *   tsx scripts/autoplay.ts [--seed <n>] [--skill rookie|pilot|ace|oracle]
 *                           [--seconds <n>] [--json] [--ladder]
 *
 * Defaults: seed 20260616, skill pilot, seconds 120. `--ladder` runs all four
 * skills on the same seed. Exits 1 with a stderr message on bad arguments.
 */
import {
  BOT_SKILLS,
  DEFAULT_AUTOPLAY_SEED,
  formatAutoplayResult,
  isBotSkill,
  runAutoplay,
  type AutoplayResult,
  type BotSkill,
} from '../src/game/autoplay';

function fail(message: string): never {
  console.error(`autoplay: ${message}`);
  process.exit(1);
}

function parseArgs(argv: readonly string[]): {
  seed: number;
  skill: BotSkill;
  seconds: number;
  json: boolean;
  ladder: boolean;
} {
  let seed = DEFAULT_AUTOPLAY_SEED;
  let skill: BotSkill = 'pilot';
  let seconds = 120;
  let json = false;
  let ladder = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--seed': {
        const raw = argv[++i];
        if (raw === undefined) fail('--seed requires a number');
        const value = Number(raw);
        if (!Number.isFinite(value)) fail(`--seed expects a finite number, got "${raw}"`);
        seed = value;
        break;
      }
      case '--skill': {
        const raw = argv[++i];
        if (raw === undefined) fail('--skill requires one of: ' + BOT_SKILLS.join(', '));
        if (!isBotSkill(raw)) fail(`unknown skill "${raw}" (expected ${BOT_SKILLS.join(' | ')})`);
        skill = raw;
        break;
      }
      case '--seconds': {
        const raw = argv[++i];
        if (raw === undefined) fail('--seconds requires a number');
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0) fail(`--seconds expects a positive number, got "${raw}"`);
        seconds = value;
        break;
      }
      case '--json':
        json = true;
        break;
      case '--ladder':
        ladder = true;
        break;
      default:
        fail(`unknown argument "${arg}"`);
    }
  }
  return { seed, skill, seconds, json, ladder };
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.ladder) {
    const results: AutoplayResult[] = [];
    for (const skill of BOT_SKILLS) {
      results.push(runAutoplay({ seed: opts.seed, skill, maxSeconds: opts.seconds }));
    }
    if (opts.json) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      console.log(results.map(formatAutoplayResult).join('\n\n'));
    }
    return;
  }
  const result = runAutoplay({ seed: opts.seed, skill: opts.skill, maxSeconds: opts.seconds });
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatAutoplayResult(result));
  }
}

main();