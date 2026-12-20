import globals from 'globals';
import html from 'eslint-plugin-html';
import js from '@eslint/js';

const auditedHtmlFiles = [
    'games/high-fidelity.html',
    'games/lofi-pup.html',
    'games/donut-chef.html',
    'games/shore-road.html',
    'games/sketch-pup.html',
    'games/nonaga.html',
];

const auditedFiles = [
    ...auditedHtmlFiles,
    'games/donut-chef-logic.js',
    'games/donut-chef.test.js',
    'games/sketch-pup-tutorials.js',
    'games/sketch-pup.test.js',
    'games/nonaga-logic.js',
    'games/nonaga.js',
    'games/nonaga-sw.js',
    'games/nonaga.test.js',
    'eslint.config.mjs',
    'playwright.config.mjs',
    'tests/**/*.{js,mjs}',
];

export default [
    {
        ...js.configs.recommended,
        files: auditedFiles,
    },
    {
        files: auditedHtmlFiles,
        plugins: { html },
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.browser,
                dataLayer: 'writable',
            },
        },
        rules: {
            'eqeqeq': ['error', 'always'],
            'no-implicit-globals': 'error',
            'no-redeclare': ['error', { builtinGlobals: false }],
            'no-undef': 'error',
            'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'all' }],
        },
    },
    {
        files: [
            'games/donut-chef-logic.js',
            'games/donut-chef.test.js',
            'games/sketch-pup-tutorials.js',
            'games/sketch-pup.test.js',
        ],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'commonjs',
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        rules: {
            'eqeqeq': ['error', 'always'],
            'no-redeclare': ['error', { builtinGlobals: false }],
            'no-undef': 'error',
            'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'all' }],
        },
    },
    {
        files: [
            'games/nonaga-logic.js',
            'games/nonaga.js',
            'games/nonaga.test.js',
            'eslint.config.mjs',
            'playwright.config.mjs',
            'tests/**/*.{js,mjs}',
        ],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        rules: {
            'eqeqeq': ['error', 'always'],
            'no-redeclare': ['error', { builtinGlobals: false }],
            'no-undef': 'error',
            'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'all' }],
        },
    },
    {
        files: ['games/nonaga-sw.js'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'script',
            globals: {
                ...globals.serviceworker,
            },
        },
        rules: {
            'eqeqeq': ['error', 'always'],
            'no-redeclare': ['error', { builtinGlobals: false }],
            'no-undef': 'error',
            'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'all' }],
        },
    },
    {
        ignores: [
            'games/*.js',
            '!games/donut-chef-logic.js',
            '!games/donut-chef.test.js',
            '!games/sketch-pup-tutorials.js',
            '!games/sketch-pup.test.js',
            '!games/nonaga-logic.js',
            '!games/nonaga.js',
            '!games/nonaga-sw.js',
            '!games/nonaga.test.js',
            'games/high-society/**',
            'node_modules/',
            'playwright-report/',
            'test-results/',
        ],
    },
];
