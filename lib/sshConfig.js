'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

// Every Host block this tool writes carries this marker comment. It's how
// `list` and `remove` know which entries are safe to touch, so they never
// list or delete a Host you configured by hand.
const MARKER = '# managed-by: vps-login';

function configPath() {
  return path.join(os.homedir(), '.ssh', 'config');
}

/**
 * Splits an SSH config file into an array of "blocks". A block is either:
 *  - { type: 'other', text: '...' }         -- comments/blank lines/global
 *                                               directives that precede the
 *                                               first "Host" line, kept as-is
 *  - { type: 'host', alias, text, managed }  -- a "Host foo" section and
 *                                               everything under it
 *
 * Keeping the original text for every untouched block means formatting,
 * comments, and unrelated hosts the user already had configured are never
 * disturbed.
 */
function parseConfig(raw) {
  const lines = raw.split(/\r?\n/);
  const blocks = [];
  let current = null;

  for (const line of lines) {
    const hostMatch = line.match(/^\s*Host\s+(.+?)\s*$/i);
    if (hostMatch) {
      if (current) blocks.push(finalizeHostBlock(current));
      // A "Host" line can declare multiple space-separated patterns; we key
      // on the first token, which is what users normally `ssh <alias>` with.
      const alias = hostMatch[1].split(/\s+/)[0];
      current = { type: 'host', alias, text: line + '\n' };
    } else if (current) {
      current.text += line + '\n';
    } else {
      if (!blocks.length || blocks[blocks.length - 1].type !== 'other') {
        blocks.push({ type: 'other', text: '' });
      }
      blocks[blocks.length - 1].text += line + '\n';
    }
  }
  if (current) blocks.push(finalizeHostBlock(current));

  return blocks;
}

function finalizeHostBlock(block) {
  block.managed = block.text.includes(MARKER);
  const hostNameMatch = block.text.match(/^\s*HostName\s+(.+?)\s*$/im);
  const userMatch = block.text.match(/^\s*User\s+(.+?)\s*$/im);
  const portMatch = block.text.match(/^\s*Port\s+(\d+)\s*$/im);
  const identityMatch = block.text.match(/^\s*IdentityFile\s+(.+?)\s*$/im);
  block.hostName = hostNameMatch ? hostNameMatch[1] : undefined;
  block.username = userMatch ? userMatch[1] : undefined;
  block.port = portMatch ? Number(portMatch[1]) : undefined;
  block.identityFile = identityMatch ? identityMatch[1] : undefined;
  return block;
}

function serializeBlocks(blocks) {
  return blocks.map((b) => b.text).join('').replace(/\n{3,}/g, '\n\n');
}

function buildHostBlock({ alias, host, username, port, identityFile }) {
  return [
    `Host ${alias}`,
    `    ${MARKER}`,
    `    HostName ${host}`,
    `    User ${username}`,
    `    Port ${port}`,
    `    IdentityFile ${identityFile}`,
    `    IdentitiesOnly yes`,
    '',
  ]
    .join('\n')
    .concat('\n');
}

function readRawConfig() {
  const file = configPath();
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function backupOnce(raw) {
  const file = configPath();
  if (raw && !fs.existsSync(`${file}.bak`)) {
    fs.writeFileSync(`${file}.bak`, raw, { mode: 0o600 });
  }
}

function writeBlocks(blocks) {
  const raw = readRawConfig();
  backupOnce(raw);
  fs.writeFileSync(configPath(), serializeBlocks(blocks), { mode: 0o600 });
}

/**
 * Adds or updates a Host alias in ~/.ssh/config, preserving every other
 * entry already in the file (and creating the file/dir if neither exists).
 */
function upsertAlias({ alias, host, username, port, identityFile }) {
  const dir = path.join(os.homedir(), '.ssh');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const raw = readRawConfig();
  const blocks = parseConfig(raw);

  const newBlockText = buildHostBlock({ alias, host, username, port, identityFile });
  const existingIndex = blocks.findIndex((b) => b.type === 'host' && b.alias === alias);

  let wasUpdate;
  if (existingIndex >= 0) {
    blocks[existingIndex] = finalizeHostBlock({ type: 'host', alias, text: newBlockText });
    wasUpdate = true;
  } else {
    if (blocks.length && !blocks[blocks.length - 1].text.endsWith('\n\n')) {
      blocks[blocks.length - 1].text += '\n';
    }
    blocks.push(finalizeHostBlock({ type: 'host', alias, text: newBlockText }));
    wasUpdate = false;
  }

  backupOnce(raw);
  fs.writeFileSync(configPath(), serializeBlocks(blocks), { mode: 0o600 });

  return { configPath: configPath(), wasUpdate };
}

/** Returns every Host block, tagged with whether vps-login manages it. */
function listAliases() {
  const blocks = parseConfig(readRawConfig()).filter((b) => b.type === 'host');
  return blocks.map(({ alias, managed, hostName, username, port, identityFile }) => ({
    alias,
    managed,
    hostName,
    username,
    port,
    identityFile,
  }));
}

/**
 * Removes the Host block for `alias`. Returns null if no such alias exists.
 * Does not check `managed` itself — callers decide whether to warn/confirm
 * before removing a block the tool didn't create.
 */
function removeAlias(alias) {
  const raw = readRawConfig();
  const blocks = parseConfig(raw);
  const index = blocks.findIndex((b) => b.type === 'host' && b.alias === alias);
  if (index === -1) return null;

  const removed = blocks[index];
  blocks.splice(index, 1);
  writeBlocks(blocks);

  return {
    alias: removed.alias,
    managed: removed.managed,
    hostName: removed.hostName,
    username: removed.username,
    port: removed.port,
    identityFile: removed.identityFile,
  };
}

/** True if any remaining Host block still references this identity file. */
function isIdentityFileStillUsed(identityFile) {
  return listAliases().some((a) => a.identityFile === identityFile);
}

module.exports = {
  upsertAlias,
  listAliases,
  removeAlias,
  isIdentityFileStillUsed,
  configPath,
  parseConfig,
  MARKER,
};
