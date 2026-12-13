// `npm run deploy`: build the Docker image, push it to the registry and, if DEPLOY_SSH is set, redeploy it on TrueNAS.
// Settings come from the environment or from an optional .env file in the repo root (see .env.example).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
try {
  process.loadEnvFile('.env');
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const image = process.env.DEPLOY_IMAGE || 'ghcr.io/vilemj-viclick/pifpaws';
const ssh = process.env.DEPLOY_SSH;
const app = process.env.DEPLOY_APP || 'pifpaws';

function run(cmd, args, hint) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  try {
    execFileSync(cmd, args, { stdio: 'inherit' });
  } catch {
    console.error(`\n${cmd} failed. ${hint}`);
    process.exit(1);
  }
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
// The second tag says which commit is running and lets you roll back.
const version = git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '');

run(
  'docker',
  ['buildx', 'build', '--platform', 'linux/amd64', '--provenance=false', '-t', `${image}:latest`, '-t', `${image}:${version}`, '--push', '.'],
  'Is Docker Desktop running? If the push was denied, run `docker login ghcr.io` once (see README, "Deploying to TrueNAS").',
);

if (ssh) {
  // -t so that sudo can ask for the password in this terminal.
  run('ssh', ['-t', ssh, `sudo midclt call -j app.redeploy ${app}`], `The image is pushed; redeploy the "${app}" app in the TrueNAS UI.`);
  console.log(`\nDeployed ${image}:${version} to ${ssh}.`);
} else {
  console.log(`\nPushed ${image}:${version}. Now update the "${app}" app in TrueNAS (or set DEPLOY_SSH to have this done for you).`);
}
