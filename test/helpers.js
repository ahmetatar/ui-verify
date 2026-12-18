import { readFileSync } from 'node:fs';

/** @param {string} path relative to test/fixtures @returns {any} */
export const fixture = (path) => JSON.parse(readFileSync(new URL(`fixtures/${path}`, import.meta.url), 'utf8'));

export const IDS = ['login-card', 'login-title', 'email-field', 'login-button', 'footer-links', 'hero-image', 'promo-badge', 'legal-text'];
