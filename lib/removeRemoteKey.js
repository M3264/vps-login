'use strict';

const fs = require('fs');
const { Client } = require('ssh2');

/**
 * Removes a specific public key line from the remote ~/.ssh/authorized_keys,
 * connecting with the key that's about to be revoked (it's still valid at
 * this point — this runs *before* the local config/key are torn down).
 *
 * Best-effort by design: if the server is unreachable, the key was already
 * removed by hand, or auth fails for any reason, this rejects with a clear
 * message and the caller decides whether that should block the rest of the
 * removal (it doesn't, by default — see bin/vps-login.js).
 */
function removeRemoteKey({ host, port, username, privateKeyPath, publicKey }) {
  return new Promise((resolve, reject) => {
    let privateKey;
    try {
      privateKey = fs.readFileSync(privateKeyPath);
    } catch (err) {
      reject(new Error(`Could not read local private key at ${privateKeyPath}: ${err.message}`));
      return;
    }

    const conn = new Client();
    const script = buildRemovalScript(publicKey);

    const timer = setTimeout(() => {
      conn.end();
      reject(new Error('Timed out connecting to remove the remote key.'));
    }, 15000);

    conn
      .on('ready', () => {
        conn.exec(script, (err, stream) => {
          if (err) {
            clearTimeout(timer);
            conn.end();
            reject(err);
            return;
          }
          let stdout = '';
          let stderr = '';
          stream
            .on('close', (code) => {
              clearTimeout(timer);
              conn.end();
              if (code !== 0) {
                reject(new Error(`Remote key removal exited with code ${code}.\n${stderr || stdout}`));
                return;
              }
              resolve();
            })
            .on('data', (d) => {
              stdout += d.toString();
            })
            .stderr.on('data', (d) => {
              stderr += d.toString();
            });
        });
      })
      .on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Could not connect to remove the remote key: ${err.message}`));
      })
      .connect({ host, port, username, privateKey, readyTimeout: 10000 });
  });
}

function buildRemovalScript(publicKey) {
  const escaped = publicKey.replace(/'/g, `'\\''`);
  return [
    'f="$HOME/.ssh/authorized_keys"',
    '[ -f "$f" ] || exit 0',
    `grep -vxF '${escaped}' "$f" > "$f.tmp" && mv "$f.tmp" "$f"`,
    'chmod 600 "$f"',
  ].join(' && ');
}

module.exports = { removeRemoteKey };
