#!/usr/bin/env node
// Fails `yarn install` early when Node is outside the `engines.node` range of the root package.json (Yarn 4 does not
// enforce `engines` itself). Supports the caret ranges joined by `||` that the pinned Backstage release requires.
'use strict';
const { engines } = require('../package.json');

const range = (engines && engines.node) || '';
const current = process.versions.node.split('.').map(Number);

const satisfies = clause => {
  const m = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(clause.trim());
  if (!m) throw new Error(`unsupported engines.node clause: "${clause}"`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (current[0] !== major) return false;
  return current[1] > minor || (current[1] === minor && current[2] >= patch);
};

if (!range.split('||').some(satisfies)) {
  console.error(
    `error: Node ${process.versions.node} does not satisfy "engines.node": "${range}" (root package.json, required by the pinned Backstage release, see backstage.json). Install a supported Node version, then run yarn install again.`,
  );
  process.exit(1);
}
