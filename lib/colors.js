'use strict';

// Minimal, dependency-free ANSI color helper. Falls back to plain text
// automatically when output isn't a TTY (e.g. piped into a log file) or
// when NO_COLOR is set, so the CLI stays scriptable/versatile.
const enabled = process.stdout.isTTY && !process.env.NO_COLOR;

function wrap(code) {
  return (str) => (enabled ? `\x1b[${code}m${str}\x1b[0m` : String(str));
}

module.exports = {
  bold: wrap(1),
  dim: wrap(2),
  red: wrap(31),
  green: wrap(32),
  yellow: wrap(33),
  blue: wrap(34),
  cyan: wrap(36),
};
