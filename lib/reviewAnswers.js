'use strict';

const prompts = require('prompts');
const c = require('./colors');

const onCancel = () => {
  console.log('\nAborted — no changes were made.');
  process.exit(1);
};

/**
 * Shows a summary of the collected answers and lets the user either
 * proceed, jump back and edit any single field (as many times as needed),
 * or cancel outright. This is the "go back and fix a mistake" step —
 * nothing in setup/remove touches the VPS or local files until this
 * function resolves.
 */
async function reviewAndEdit(answers) {
  const current = { ...answers };

  while (true) {
    printSummary(current);

    const { action } = await prompts(
      {
        type: 'select',
        name: 'action',
        message: 'Look right?',
        choices: [
          { title: 'Yes, continue', value: 'confirm' },
          { title: 'Edit a field', value: 'edit' },
          { title: 'Cancel', value: 'cancel' },
        ],
      },
      { onCancel }
    );

    if (action === 'cancel') {
      console.log('Aborted — no changes were made.');
      process.exit(1);
    }
    if (action === 'confirm') {
      return current;
    }

    const { field } = await prompts(
      {
        type: 'select',
        name: 'field',
        message: 'Edit which field?',
        choices: [
          { title: `Host           ${current.host}`, value: 'host' },
          { title: `Username       ${current.username}`, value: 'username' },
          { title: `Port           ${current.port}`, value: 'port' },
          { title: `Password       ${'*'.repeat(Math.min(current.password.length, 8))}`, value: 'password' },
          { title: `Alias          ${current.alias}`, value: 'alias' },
          { title: '‹ back', value: 'back' },
        ],
      },
      { onCancel }
    );

    if (field === 'back') continue;

    current[field] = await promptSingleField(field, current);
  }
}

async function promptSingleField(field, current) {
  const config = {
    host: { type: 'text', message: 'VPS IP address or hostname:' },
    username: { type: 'text', message: 'SSH username:' },
    port: { type: 'number', message: 'SSH port:', min: 1, max: 65535 },
    password: { type: 'password', message: 'VPS password:' },
    alias: {
      type: 'text',
      message: 'Preferred SSH alias:',
      validate: (v) =>
        /^[a-zA-Z0-9._-]+$/.test(v || '') ? true : 'Use letters, numbers, dots, dashes or underscores only',
    },
  }[field];

  const { value } = await prompts(
    { name: 'value', initial: current[field], ...config },
    { onCancel }
  );
  return value;
}

function printSummary(a) {
  console.log('');
  console.log(c.bold('Review before continuing:'));
  console.log(`  ${c.dim('Host:')}     ${a.host}`);
  console.log(`  ${c.dim('Username:')} ${a.username}`);
  console.log(`  ${c.dim('Port:')}     ${a.port}`);
  console.log(`  ${c.dim('Password:')} ${'*'.repeat(Math.min(a.password.length, 8))}`);
  console.log(`  ${c.dim('Alias:')}    ${a.alias}`);
}

module.exports = { reviewAndEdit };
