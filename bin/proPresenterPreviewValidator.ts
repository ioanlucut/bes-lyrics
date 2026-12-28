import chalk from 'chalk';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ERROR_CODE,
  getConversionProblems,
  getMetadataProblems,
  getVerifiedDir,
  readSongFiles,
} from '../src/index.js';
import './env.js';

const DEFAULT_MIGRATOR_DIR = '../bes-propres7-migrator';

const METADATA_ADVICE =
  'Fix songs that cannot be read or share an `id`. For the rest, wait for the AutoUpdateMeta commit and approve its run, or run `npm run meta:ci` and commit the result.';
const CONVERSION_ADVICE =
  'The metadata is current, so check the songs above and the converter output.';

const report = (problems: string[], advice: string) => {
  problems.forEach((problem) => console.log(`- ${problem}`));
  console.log(chalk.red(`The ProPresenter preview failed. ${advice}`));
  process.exitCode = ERROR_CODE;
};

// The converter logs every song to stdout; only its errors are shown.
const convert = (migratorDir: string, sourceDir: string, outDir: string) => {
  const { error, signal, status } = spawnSync('npm', ['run', 'convert:local'], {
    cwd: migratorDir,
    env: {
      ...process.env,
      CONNECT_TO_G_DRIVE: 'false',
      LOCAL_OUT_DIR: outDir,
      LOCAL_SOURCE_DIR: sourceDir,
      TZ: 'Europe/Bucharest',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  if (error) {
    throw error;
  }

  return status === 0
    ? []
    : [`The converter failed (exit code ${status ?? signal}).`];
};

const runPreview = async (dir: string, migratorDir: string) => {
  const sourceDir = path.resolve(dir);
  const songs = await readSongFiles(sourceDir);
  const metadataProblems = getMetadataProblems(songs);

  if (metadataProblems.length) {
    report(metadataProblems, METADATA_ADVICE);

    return;
  }

  // A fresh folder makes the converter write every song, not a diff.
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bes-propresenter-'));

  try {
    const converterProblems = convert(migratorDir, sourceDir, outDir);
    const problems = converterProblems.length
      ? converterProblems
      : getConversionProblems(songs, outDir);

    if (problems.length) {
      report(problems, CONVERSION_ADVICE);

      return;
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }

  console.log(
    `All ${songs.length} songs in ${dir} convert to one presentation each, and the manifest matches.`,
  );
};

await runPreview(
  getVerifiedDir(),
  path.resolve(process.argv[2] ?? DEFAULT_MIGRATOR_DIR),
);
