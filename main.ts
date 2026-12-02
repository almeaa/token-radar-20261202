import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const moduleDirectory = fileURLToPath(new URL('.', import.meta.url));
const screenshotName = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function parseArguments(argv: string[]): Map<string, string> {
  const options = new Map<string, string>();
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!;
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`);

    const separator = token.indexOf('=');
    const name = token.slice(2, separator === -1 ? undefined : separator);
    if (name.length === 0) throw new Error('an option name cannot be empty');

    let value: string;
    if (separator !== -1) {
      value = token.slice(separator + 1);
    } else {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`--${name} needs a value`);
      value = next;
      index++;
    }
    options.set(name, value);
  }
  return options;
}

function copyRegularFiles(source: string, destination: string, validateNames: boolean): number {
  mkdirSync(destination, { recursive: true });
  let copied = 0;
  for (const name of readdirSync(source)) {
    if (name.startsWith('.')) continue;
    const from = join(source, name);
    if (!statSync(from).isFile()) continue;
    if (validateNames && !screenshotName.test(name)) {
      throw new Error(`invalid screenshot name: ${name}`);
    }
    copyFileSync(from, join(destination, name));
    copied++;
  }
  return copied;
}

function stop(message: string, code: number): never {
  console.error(message);
  process.exit(code);
}

function run(): void {
  const options = parseArguments(process.argv.slice(2));
  const inputOption = options.get('input') ?? '/input';
  const inputFile = inputOption.endsWith('.json') ? inputOption : join(inputOption, 'snapshot.json');
  const outputDirectory = options.get('output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  if (!existsSync(inputFile)) stop(`input snapshot does not exist: ${inputFile}`, 2);

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) stop(issue, 1);

  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(join(outputDirectory, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outputDirectory, 'data.js'), dataScript(radar));

  copyRegularFiles(join(moduleDirectory, 'dashboard'), join(outputDirectory, 'dashboard'), false);
  const screenshotCount = copyRegularFiles(
    join(moduleDirectory, 'screenshots'),
    join(outputDirectory, 'screenshots'),
    true,
  );
  if (screenshotCount < 3) stop(`expected at least 3 screenshots; copied ${screenshotCount}`, 1);

  const dossier = buildDossier(outputDirectory, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  });
  writeFileSync(join(outputDirectory, 'dossier.json'), dossier);

  console.log(
    `Protocols: ${radar.scanned_count}; watchlist: ${radar.watchlist_size}; board rows: ${board.length} (early: ${radar.early_size}; live set aside: ${radar.live_size}).`,
  );
  console.log(
    `Written: ${join(outputDirectory, 'board.json')}, ${join(outputDirectory, 'data.js')}, ${join(outputDirectory, 'dashboard')}/, ${join(outputDirectory, 'screenshots')}/, ${join(outputDirectory, 'dossier.json')}`,
  );
}

try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
