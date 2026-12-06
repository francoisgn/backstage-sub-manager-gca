'use strict';
// Import boundary of ADR 0001 for the ESLint config of a package. Takes glob-like package patterns (`*` within a path
// segment, `**` across segments; a leading `!` makes an exception, as in .gitignore: it re-allows what the patterns
// BEFORE it forbid, and a later forbidding pattern forbids it again) and returns the Backstage ESLint factory options that forbid them in
//   - static imports and `export ... from` (no-restricted-imports, error message names the import),
//   - dynamic `import('x')`, `require('x')` and `import x = require('x')` (no-restricted-syntax).
// Caught: the forms above with a string literal or an expression-free template literal as specifier. Not caught: a
// specifier computed at run time (a variable, a template with an expression, a concatenation), `require.resolve`,
// `module.require`, and `/// <reference>` directives.

const toRegExpSource = pattern =>
  `^${pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*')}$`;

// One regular expression source for the forbidden specifiers, exceptions applied in order (last match wins).
const forbiddenSource = patterns => {
  let terms = [];
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      const allowed = toRegExpSource(pattern.slice(1));
      terms = terms.map(term => `(?!${allowed})${term}`);
    } else {
      terms.push(`(?:${toRegExpSource(pattern)})`);
    }
  }
  return terms.map(term => `(?:${term})`).join('|');
};

const syntaxFor = patterns => {
  // An esquery regex literal cannot contain a `/`, not even escaped: write it as \x2f
  const source = forbiddenSource(patterns).replace(/\//g, '\\x2f');
  const message =
    'Import boundary (ADR 0001): this package may not load that module';
  return [
    {
      selector: `ImportExpression[source.value=/${source}/]`,
      message: `${message} (dynamic import).`,
    },
    {
      selector: `CallExpression[callee.name='require'][arguments.0.value=/${source}/]`,
      message: `${message} (require).`,
    },
    {
      selector: `CallExpression[callee.name='require'][arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked=/${source}/]`,
      message: `${message} (require, template literal).`,
    },
    {
      selector: `ImportExpression > TemplateLiteral[expressions.length=0][quasis.0.value.cooked=/${source}/]`,
      message: `${message} (dynamic import, template literal).`,
    },
    {
      selector: `TSImportEqualsDeclaration[moduleReference.expression.value=/${source}/]`,
      message: `${message} (import = require).`,
    },
  ];
};

// The Backstage role configuration of some roles (frontend-plugin) sets its own `no-restricted-syntax`, and its test
// override replaces both rules (dropping `restrictedImportPatterns`), so the boundary is appended to the final
// configuration, in the main rules and in every override that sets the rule, and the severity is raised to error.
module.exports = (dir, patterns) => {
  const config = require('@backstage/cli/config/eslint-factory')(dir, {
    restrictedImportPatterns: patterns,
  });
  const extra = syntaxFor(patterns);
  const appendSyntax = rules => {
    const [, ...current] = [].concat(
      rules['no-restricted-syntax'] ?? ['error'],
    );
    rules['no-restricted-syntax'] = ['error', ...current, ...extra];
  };
  // Adds the package patterns to the options object of no-restricted-imports, keeping what is already there.
  const appendImports = rules => {
    const [severity = 2, options = {}, ...rest] = [].concat(
      rules['no-restricted-imports'] ?? [2],
    );
    const have = new Set(options.patterns ?? []);
    rules['no-restricted-imports'] = [
      severity === 0 || severity === 'off' ? 2 : severity,
      {
        ...options,
        patterns: [
          ...(options.patterns ?? []),
          ...patterns.filter(p => !have.has(p)),
        ],
      },
      ...rest,
    ];
  };
  config.rules = config.rules ?? {};
  appendSyntax(config.rules);
  for (const override of config.overrides ?? []) {
    if (!override.rules) continue;
    if (override.rules['no-restricted-syntax']) appendSyntax(override.rules);
    if (override.rules['no-restricted-imports']) appendImports(override.rules);
  }
  return config;
};
