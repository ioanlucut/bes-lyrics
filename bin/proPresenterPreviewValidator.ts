import chalk from 'chalk';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { pick } from 'lodash-es';
import os from 'os';
import path from 'path';
import {
  ERROR_CODE,
  getConversionProblems,
  getLogExcerpt,
  getMetadataProblems,
  getVerifiedDir,
  readSongFiles,
  SongFile,
  toSafeLogLine,
} from '../src/index.js';
import './env.js';

const DEFAULT_MIGRATOR_DIR = '../bes-propres7-migrator';

// The converter gets no other variables, so its log cannot reveal them.
const CONVERTER_ENV_VARIABLES = ['CI', 'HOME', 'PATH', 'TMPDIR'];

const MIGRATOR_ADVICE =
  'Pass the directory of a converter checkout; docs/architecture.md shows how to create one.';
const METADATA_ADVICE =
  'Fix songs that cannot be read, do not start with `[title]` or share an `id`. For the rest, wait for the AutoUpdateMeta commit and approve its run, or run `npm run meta:ci` and commit the result.';
const CONVERSION_ADVICE =
  'The metadata is current, so check the songs above and the converter output.';

const report = (problems: string[], advice: string) => {
  problems.forEach((problem) => console.log(`- ${toSafeLogLine(problem)}`));
  console.log(chalk.red(`The ProPresenter preview failed. ${advice}`));
  process.exitCode = ERROR_CODE;
};

const printLogExcerpt = (logPath: string, songs: SongFile[]) => {
  console.log(`End of the converter's ${path.basename(logPath)}:`);
  getLogExcerpt(fs.readFileSync(logPath, 'utf8'), songs).forEach((line) =>
    console.log(`  | ${line}`),
  );
};

// The converter logs every song, so its output is shown only when it fails.
// It goes to files because a captured child process has an output limit.
const convert = (
  migratorDir: string,
  sourceDir: string,
  workDir: string,
  songs: SongFile[],
) => {
  const outDir = path.join(workDir, 'out');
  const logPaths = ['stdout', 'stderr'].map((name) => path.join(workDir, name));

  fs.mkdirSync(outDir);

  const { error, signal, status } = spawnSync('npm', ['run', 'convert:local'], {
    cwd: migratorDir,
    env: {
      ...pick(process.env, CONVERTER_ENV_VARIABLES),
      CONNECT_TO_G_DRIVE: 'false',
      LOCAL_OUT_DIR: outDir,
      LOCAL_SOURCE_DIR: sourceDir,
      TZ: 'Europe/Bucharest',
    },
    stdio: ['ignore', ...logPaths.map((logPath) => fs.openSync(logPath, 'w'))],
  });

  if (error) {
    throw error;
  }

  if (status === 0) {
    return getConversionProblems(songs, outDir);
  }

  logPaths.forEach((logPath) => printLogExcerpt(logPath, songs));

  return [`The converter failed (exit code ${status ?? signal}).`];
};

const runPreview = async (migratorDir: string) => {
  if (!fs.existsSync(path.join(migratorDir, 'package.json'))) {
    report(
      [`There is no converter in "${migratorDir}": package.json is missing.`],
      MIGRATOR_ADVICE,
    );

    return;
  }

  const dir = getVerifiedDir();
  const sourceDir = path.resolve(dir);
  const songs = await readSongFiles(sourceDir);
  const metadataProblems = getMetadataProblems(songs);

  if (metadataProblems.length) {
    report(metadataProblems, METADATA_ADVICE);

    return;
  }

  // A fresh folder makes the converter write every song, not a diff.
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bes-propresenter-'));

  try {
    const problems = convert(migratorDir, sourceDir, workDir, songs);

    if (problems.length) {
      report(problems, CONVERSION_ADVICE);

      return;
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  console.log(
    `All ${songs.length} songs in ${dir} convert to one presentation each, and the manifest matches.`,
  );
};

await runPreview(path.resolve(process.argv[2] ?? DEFAULT_MIGRATOR_DIR));
