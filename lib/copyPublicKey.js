'use strict';

const { Client } = require('ssh2');

/**
 * Connects once using the supplied password and appends the given public
 * key to ~/.ssh/authorized_keys on the remote host — the remote-side
 * equivalent of ssh-copy-id, built from scratch so it works the same way
 * across Linux distros without depending on ssh-copy-id being installed.
 *
 * Idempotent: de-duplicates authorized_keys, so re-running this tool
 * against the same host never creates duplicate entries.
 */
function installPublicKey({ host, port, username, password, publicKey }) {
  return new Promise((resolve, reject) => {
    const conn = new Client();

    const remoteScript = buildRemoteScript(publicKey);

    conn
      .on('ready', () => {
        conn.exec(remoteScript, (err, stream) => {
          if (err) {
            conn.end();
            reject(new Error(`Failed to run remote setup command: ${err.message}`));
            return;
          }

          let stdout = '';
          let stderr = '';

          stream
            .on('close', (code) => {
              conn.end();
              if (code !== 0) {
                reject(
                  new Error(
                    `Remote key installation exited with code ${code}.\n${stderr || stdout}`
                  )
                );
                return;
              }
              resolve({ stdout, stderr });
            })
            .on('data', (data) => {
              stdout += data.toString();
            })
            .stderr.on('data', (data) => {
              stderr += data.toString();
            });
        });
      })
      .on('error', (err) => {
        reject(translateConnectionError(err, { host, port, username }));
      })
      .connect({
        host,
        port,
        username,
        password,
        readyTimeout: 20000,
        tryKeyboard: true,
      });

    // Some hardened servers only offer keyboard-interactive auth for
    // password logins rather than plain "password" auth.
    conn.on('keyboard-interactive', (name, instructions, lang, prompts, finish) => {
      finish([password]);
    });
  });
}

function buildRemoteScript(publicKey) {
  const escaped = publicKey.replace(/'/g, `'\\''`);
  return [
    'umask 077',
    'mkdir -p "$HOME/.ssh"',
    'chmod 700 "$HOME/.ssh"',
    'touch "$HOME/.ssh/authorized_keys"',
    `grep -qxF '${escaped}' "$HOME/.ssh/authorized_keys" || echo '${escaped}' >> "$HOME/.ssh/authorized_keys"`,
    'sort -u -o "$HOME/.ssh/authorized_keys" "$HOME/.ssh/authorized_keys"',
    'chmod 600 "$HOME/.ssh/authorized_keys"',
  ].join(' && ');
}

function translateConnectionError(err, { host, port, username }) {
  const msg = (err && err.message) || String(err);

  if (err && err.level === 'client-authentication') {
    return new Error(
      `Authentication to ${username}@${host}:${port} failed — check the username and password.`
    );
  }
  if (msg.includes('ECONNREFUSED')) {
    return new Error(
      `Connection refused by ${host}:${port}. Check the host/port and that the SSH service is running.`
    );
  }
  if (msg.includes('ETIMEDOUT') || msg.includes('timed out')) {
    return new Error(
      `Connection to ${host}:${port} timed out. Check the host address and any firewall rules.`
    );
  }
  if (msg.includes('ENOTFOUND') || msg.includes('EAI_AGAIN')) {
    return new Error(`Could not resolve host "${host}". Check the hostname/IP for typos.`);
  }
  return new Error(`Connection to ${host}:${port} failed: ${msg}`);
}

module.exports = { installPublicKey };
