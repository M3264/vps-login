'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const DEFAULT_KEY_CANDIDATES = ['id_ed25519', 'id_rsa', 'id_ecdsa'];

function sshDir() {
  return path.join(os.homedir(), '.ssh');
}

/**
 * Looks for an existing usable key pair before generating a new one, so
 * re-running the tool (or pointing it at a second VPS) doesn't litter
 * ~/.ssh with duplicate keys.
 */
function findExistingKey(customPath) {
  const dir = sshDir();
  const candidates = customPath
    ? [customPath]
    : DEFAULT_KEY_CANDIDATES.map((name) => path.join(dir, name));

  for (const candidate of candidates) {
    const pub = `${candidate}.pub`;
    if (fs.existsSync(candidate) && fs.existsSync(pub)) {
      return { privateKeyPath: candidate, publicKeyPath: pub };
    }
  }
  return null;
}

function ensureSshDir() {
  const dir = sshDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function runSshKeygen(args) {
  return new Promise((resolve, reject) => {
    execFile('ssh-keygen', args, (err, stdout, stderr) => {
      if (err) {
        reject(
          new Error(
            `ssh-keygen failed (${err.message}). Make sure OpenSSH client tools are installed ` +
              `and available on your PATH.\n${stderr || ''}`
          )
        );
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

/**
 * Ensures a usable SSH key pair exists locally.
 *
 * @param {object} opts
 * @param {string} [opts.keyPath] - explicit path to use/create (versatility: lets
 *   users keep a dedicated key per VPS instead of sharing one default key)
 * @param {string} [opts.keyType] - "ed25519" (default) | "rsa" | "ecdsa"
 * @param {boolean} [opts.forceNew] - generate a fresh key even if one exists
 * @param {string} [opts.alias] - used to derive a sensible default key name
 */
async function ensureKeyPair({ keyPath, keyType = 'ed25519', forceNew = false, alias } = {}) {
  ensureSshDir();

  if (!forceNew) {
    const existing = findExistingKey(keyPath);
    if (existing) {
      return { ...existing, generated: false };
    }
  }

  const targetPath =
    keyPath || path.join(sshDir(), alias ? `id_${sanitize(alias)}_${keyType}` : `id_${keyType}`);

  if (fs.existsSync(targetPath) && !forceNew) {
    return { privateKeyPath: targetPath, publicKeyPath: `${targetPath}.pub`, generated: false };
  }

  const args =
    keyType === 'rsa'
      ? ['-t', 'rsa', '-b', '4096', '-f', targetPath, '-N', '', '-C', comment()]
      : keyType === 'ecdsa'
      ? ['-t', 'ecdsa', '-b', '521', '-f', targetPath, '-N', '', '-C', comment()]
      : ['-t', 'ed25519', '-f', targetPath, '-N', '', '-C', comment()];

  await runSshKeygen(args);
  fs.chmodSync(targetPath, 0o600);

  return { privateKeyPath: targetPath, publicKeyPath: `${targetPath}.pub`, generated: true };
}

function comment() {
  return `vps-login-cli@${os.hostname()}`;
}

function sanitize(str) {
  return String(str).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function readPublicKey(publicKeyPath) {
  return fs.readFileSync(publicKeyPath, 'utf8').trim();
}

module.exports = { ensureKeyPair, readPublicKey, findExistingKey };
