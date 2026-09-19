#!/usr/bin/env node
'use strict';

const { Command } = require('commander');
const prompts = require('prompts');

const { promptUser } = require('../lib/promptUser');
const { reviewAndEdit } = require('../lib/reviewAnswers');
const { ensureKeyPair, readPublicKey } = require('../lib/sshKeygen');
const { installPublicKey } = require('../lib/copyPublicKey');
const { removeRemoteKey } = require('../lib/removeRemoteKey');
const { upsertAlias, listAliases, removeAlias, isIdentityFileStillUsed, configPath } = require('../lib/sshConfig');
const { testConnection } = require('../lib/testConnection');
const c = require('../lib/colors');
const fs = require('fs');

const pkg = require('../package.json');

const program = new Command();
program.name('vps-login').version(pkg.version);

// ---------------------------------------------------------------------
// `vps-login [setup]` (default) — the guided wizard
// ---------------------------------------------------------------------
const setupCmd = program
  .command('setup', { isDefault: true })
  .description('Guided setup for passwordless SSH login (default command)')
  .option('-H, --host <host>', 'VPS IP address or hostname')
  .option('-u, --username <username>', 'SSH username')
  .option('-p, --port <port>', 'SSH port', (v) => parseInt(v, 10))
  .option('-P, --password <password>', 'VPS password (avoid in shared shell history — omit to be prompted)')
  .option('-a, --alias <alias>', 'SSH config alias, e.g. "myvps"')
  .option('-k, --key-path <path>', 'Explicit path to an SSH key to create/reuse')
  .option('-t, --key-type <type>', 'Key type if generating a new key: ed25519 | rsa | ecdsa', 'ed25519')
  .option('--force-new-key', 'Generate a brand-new key even if a usable one already exists', false)
  .option('--skip-test', 'Skip the final passwordless connection test', false)
  .option('--dry-run', 'Show what would happen without changing anything', false)
  .option('-y, --yes', 'Non-interactive: fail instead of prompting, skip the review step', false)
  .action(runSetup);

async function runSetup(opts) {
  printBanner();

  if (opts.yes) {
    const missing = ['host', 'username', 'password', 'alias'].filter((k) => !opts[k]);
    if (missing.length) {
      console.error(c.red(`Missing required option(s) for --yes mode: ${missing.join(', ')}`));
      process.exit(1);
    }
  }

  let answers = await promptUser({
    host: opts.host,
    username: opts.username,
    port: opts.port,
    password: opts.password,
    alias: opts.alias,
  });
  answers.port = Number(answers.port) || 22;

  // The whole point of this step: let the user catch and fix a typo'd
  // host/port/alias/password before anything is written or connected to.
  if (!opts.yes) {
    answers = await reviewAndEdit(answers);
  }

  if (opts.dryRun) {
    console.log(c.bold('\nDry run — no changes will be made.\n'));
    console.log(`  Would connect to ${answers.username}@${answers.host}:${answers.port} once (password)`);
    console.log(`  Would generate/reuse a ${opts.keyType} key${opts.keyPath ? ` at ${opts.keyPath}` : ''}`);
    console.log(`  Would install that key in the VPS's ~/.ssh/authorized_keys`);
    console.log(`  Would add/update Host "${answers.alias}" in ${configPath()}`);
    console.log(`  Would then run: ${c.cyan(`ssh ${answers.alias}`)}\n`);
    return;
  }

  step(1, 'Preparing a local SSH key');
  const key = await ensureKeyPair({
    keyPath: opts.keyPath,
    keyType: opts.keyType,
    forceNew: opts.forceNew,
    alias: answers.alias,
  });
  console.log(
    key.generated
      ? c.green(`  Generated new ${opts.keyType} key at ${key.privateKeyPath}`)
      : c.dim(`  Reusing existing key at ${key.privateKeyPath}`)
  );
  const publicKey = readPublicKey(key.publicKeyPath);

  step(2, `Connecting to ${answers.username}@${answers.host}:${answers.port} (password, one time)`);
  await installPublicKey({
    host: answers.host,
    port: answers.port,
    username: answers.username,
    password: answers.password,
    publicKey,
  });
  console.log(c.green('  Public key installed in ~/.ssh/authorized_keys on the VPS'));

  step(3, 'Updating local SSH config');
  const { wasUpdate } = upsertAlias({
    alias: answers.alias,
    host: answers.host,
    username: answers.username,
    port: answers.port,
    identityFile: key.privateKeyPath,
  });
  console.log(
    c.green(
      `  ${wasUpdate ? 'Updated' : 'Added'} Host "${answers.alias}" in ${configPath()} ` +
        '(existing entries left untouched)'
    )
  );

  if (!opts.skipTest) {
    step(4, 'Verifying passwordless login');
    try {
      await testConnection({
        host: answers.host,
        port: answers.port,
        username: answers.username,
        privateKeyPath: key.privateKeyPath,
      });
      console.log(c.green('  Passwordless connection confirmed'));
    } catch (err) {
      console.log(c.yellow(`  Could not auto-verify: ${err.message}`));
      console.log(c.dim('  This can happen behind strict firewalls/2FA — try the alias manually.'));
    }
  }

  console.log('');
  console.log(c.bold(c.green('Done!')) + ` You can now connect any time with:\n`);
  console.log('    ' + c.cyan(`ssh ${answers.alias}`));
  console.log('');
}

// ---------------------------------------------------------------------
// `vps-login list`
// ---------------------------------------------------------------------
program
  .command('list')
  .alias('ls')
  .description('List VPS aliases in ~/.ssh/config, noting which vps-login manages')
  .action(() => {
    const aliases = listAliases();
    if (!aliases.length) {
      console.log('No Host entries found in ' + configPath());
      return;
    }
    console.log(c.bold(`\nHost entries in ${configPath()}:\n`));
    for (const a of aliases) {
      const tag = a.managed ? c.green('[vps-login]') : c.dim('[manual]');
      const dest = [a.username, a.hostName].filter(Boolean).join('@') || c.dim('(no HostName)');
      const portStr = a.port ? `:${a.port}` : '';
      console.log(`  ${tag} ${c.cyan(a.alias)}  →  ${dest}${portStr}`);
    }
    console.log('');
  });

// ---------------------------------------------------------------------
// `vps-login remove <alias>`
// ---------------------------------------------------------------------
program
  .command('remove <alias>')
  .alias('rm')
  .description('Remove a configured alias: revokes the remote key, updates ~/.ssh/config')
  .option('--keep-remote-key', 'Do not try to remove the public key from the remote authorized_keys', false)
  .option('--keep-local-key', 'Do not delete the local key pair even if nothing else uses it', false)
  .option('-y, --yes', 'Skip confirmation prompts', false)
  .action(runRemove);

async function runRemove(alias, opts) {
  const aliases = listAliases();
  const entry = aliases.find((a) => a.alias === alias);

  if (!entry) {
    console.error(c.red(`No Host "${alias}" found in ${configPath()}.`));
    console.error(c.dim('Run `vps-login list` to see configured aliases.'));
    process.exit(1);
  }

  if (!entry.managed) {
    console.log(
      c.yellow(
        `Warning: "${alias}" was not created by vps-login (no managed-by marker). ` +
          'Removing it will still delete the Host block from your config.'
      )
    );
  }

  if (!opts.yes) {
    const { ok } = await prompts({
      type: 'confirm',
      name: 'ok',
      message: `Remove "${alias}" (${entry.username || '?'}@${entry.hostName || '?'})?`,
      initial: false,
    });
    if (!ok) {
      console.log('Cancelled — no changes were made.');
      return;
    }
  }

  // Best-effort: strip the key from the server first, while it's still
  // installed and can be used to authenticate.
  if (!opts.keepRemoteKey && entry.identityFile && entry.hostName) {
    try {
      const publicKey = readPublicKey(`${entry.identityFile}.pub`);
      await removeRemoteKey({
        host: entry.hostName,
        port: entry.port || 22,
        username: entry.username,
        privateKeyPath: entry.identityFile,
        publicKey,
      });
      console.log(c.green(`Removed the key from ${entry.hostName}'s authorized_keys`));
    } catch (err) {
      console.log(c.yellow(`Could not remove the remote key automatically: ${err.message}`));
      console.log(c.dim('You may want to clean up ~/.ssh/authorized_keys on the server by hand.'));
    }
  }

  const removed = removeAlias(alias);
  console.log(c.green(`Removed Host "${alias}" from ${configPath()}`));

  if (!opts.keepLocalKey && removed.identityFile) {
    if (isIdentityFileStillUsed(removed.identityFile)) {
      console.log(c.dim(`Kept local key ${removed.identityFile} — still used by another alias.`));
    } else {
      let deleteIt = !opts.yes ? null : true;
      if (deleteIt === null) {
        const { ok } = await prompts({
          type: 'confirm',
          name: 'ok',
          message: `Also delete the local key pair at ${removed.identityFile}?`,
          initial: false,
        });
        deleteIt = ok;
      }
      if (deleteIt) {
        try {
          fs.unlinkSync(removed.identityFile);
          fs.unlinkSync(`${removed.identityFile}.pub`);
          console.log(c.green(`Deleted local key pair at ${removed.identityFile}`));
        } catch (err) {
          console.log(c.yellow(`Could not delete local key files: ${err.message}`));
        }
      }
    }
  }

  console.log('');
}

// ---------------------------------------------------------------------
program.parseAsync(process.argv).catch((err) => {
  console.error(c.red(`\nFailed: ${err.message}`));
  process.exitCode = 1;
});

function step(n, label) {
  console.log(c.bold(`\n[${n}/4] ${label}`));
}

function printBanner() {
  console.log(c.bold(c.blue('\nvps-login')) + c.dim(` v${pkg.version}`));
  console.log(c.dim('Turning first-time SSH setup into one guided command.\n'));
}
