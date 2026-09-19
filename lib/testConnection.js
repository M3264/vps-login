'use strict';

const fs = require('fs');
const { Client } = require('ssh2');

/**
 * Verifies the freshly-installed key actually works, by connecting with
 * *no password at all* and running a harmless remote command. This is the
 * final proof the guided setup succeeded end-to-end.
 */
function testConnection({ host, port, username, privateKeyPath }) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    const privateKey = fs.readFileSync(privateKeyPath);

    const timer = setTimeout(() => {
      conn.end();
      reject(new Error('Timed out verifying the passwordless connection.'));
    }, 15000);

    conn
      .on('ready', () => {
        conn.exec('echo vps-login-cli-ok && whoami', (err, stream) => {
          if (err) {
            clearTimeout(timer);
            conn.end();
            reject(err);
            return;
          }
          let out = '';
          stream
            .on('close', () => {
              clearTimeout(timer);
              conn.end();
              resolve(out.trim());
            })
            .on('data', (d) => {
              out += d.toString();
            });
        });
      })
      .on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Passwordless verification failed: ${err.message}`));
      })
      .connect({
        host,
        port,
        username,
        privateKey,
        readyTimeout: 10000,
      });
  });
}

module.exports = { testConnection };
