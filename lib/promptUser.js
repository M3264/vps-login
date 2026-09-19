'use strict';

const prompts = require('prompts');
const os = require('os');

/**
 * Gathers connection details. Any value already supplied via CLI flags
 * (passed in as `preset`) is used as-is and skipped in the interactive
 * prompt, so the tool works both as a guided wizard and as a scriptable,
 * fully-flagged non-interactive command (see bin/vps-login.js --help).
 */
async function promptUser(preset = {}) {
  const questions = [];

  if (!preset.host) {
    questions.push({
      type: 'text',
      name: 'host',
      message: 'VPS IP address or hostname:',
      validate: (v) => (v && v.trim().length > 0 ? true : 'Host is required'),
    });
  }

  if (!preset.username) {
    questions.push({
      type: 'text',
      name: 'username',
      message: 'SSH username:',
      initial: 'root',
    });
  }

  if (!preset.port) {
    questions.push({
      type: 'number',
      name: 'port',
      message: 'SSH port:',
      initial: 22,
      min: 1,
      max: 65535,
    });
  }

  if (!preset.password && !preset.skipPasswordPrompt) {
    questions.push({
      type: 'password',
      name: 'password',
      message: 'VPS password (used once, never stored):',
      validate: (v) => (v && v.length > 0 ? true : 'Password is required for first-time setup'),
    });
  }

  if (!preset.alias) {
    questions.push({
      type: 'text',
      name: 'alias',
      message: 'Preferred SSH alias (e.g. "myvps"):',
      initial: guessAliasDefault(preset.host),
      validate: (v) =>
        /^[a-zA-Z0-9._-]+$/.test(v || '') ? true : 'Use letters, numbers, dots, dashes or underscores only',
    });
  }

  const onCancel = () => {
    console.log('\nAborted — no changes were made.');
    process.exit(1);
  };

  const answers = await prompts(questions, { onCancel });

  return {
    host: preset.host || answers.host,
    username: preset.username || answers.username || 'root',
    port: preset.port || answers.port || 22,
    password: preset.password || answers.password || '',
    alias: preset.alias || answers.alias,
  };
}

function guessAliasDefault(host) {
  if (!host) return 'myvps';
  const cleaned = host.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'myvps';
}

module.exports = { promptUser };
