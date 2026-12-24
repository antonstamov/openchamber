import { describe, expect, test } from 'bun:test';

import { agentLabel, agentLabelById } from './agentLabel';
import { dict as en } from './i18n/messages/en';
import { dict as ru } from './i18n/messages/ru';
import type { I18nKey } from './i18n/store';

const english = (key: I18nKey) => en[key];
const russian = (key: I18nKey) => ru[key];

describe('agentLabel', () => {
    test('prefers the display name', () => {
        expect(agentLabel({ name: 'code-reviewer', displayName: 'Code Reviewer' }, russian)).toBe('Code Reviewer');
        expect(agentLabel({ name: 'build', displayName: 'My Builder' }, russian)).toBe('My Builder');
    });

    test('falls back to the capitalized id when the display name is blank', () => {
        expect(agentLabel({ name: 'reviewer', displayName: '  ' }, english)).toBe('Reviewer');
    });

    test('translates built-in display names without changing the selected id', () => {
        const build = { name: 'build', displayName: 'Build', native: true };
        expect(agentLabel(build, english)).toBe('Build');
        expect(agentLabel(build, russian)).toBe('Сборка');
        expect(build.name).toBe('build');
        expect(agentLabel({ name: 'plan', displayName: 'plan', native: true }, russian)).toBe('План');
    });

    test('translates a built-in name only for an agent confirmed as built-in', () => {
        expect(agentLabel({ name: 'explore', displayName: 'Explore', native: true }, russian)).toBe('Исследование');
        expect(agentLabel({ name: 'explore', displayName: 'Explore', native: false }, russian)).toBe('Explore');
        expect(agentLabel({ name: 'build', displayName: 'build' }, russian)).toBe('build');
    });
});

describe('agentLabelById', () => {
    const catalog = [
        { name: 'build', displayName: 'Race Engineer', native: true },
        { name: 'reviewer', displayName: 'Code Reviewer' },
    ];

    test('labels a runtime id with the catalog display name', () => {
        expect(agentLabelById(catalog, 'build', english)).toBe('Race Engineer');
        expect(agentLabelById(catalog, 'reviewer', english)).toBe('Code Reviewer');
    });

    test('keeps an id the catalog does not hold exactly as written', () => {
        expect(agentLabelById(catalog, 'plan', english)).toBe('plan');
        expect(agentLabelById(catalog, 'plan', russian)).toBe('plan');
        expect(agentLabelById(catalog, 'incident-Triage', english)).toBe('incident-Triage');
    });

    test('translates a built-in until its catalog arrives, then lets the custom name win', () => {
        expect(agentLabelById([], 'build', russian)).toBe('Сборка');
        expect(agentLabelById([], 'build', english)).toBe('build');
        expect(agentLabelById([], 'incident', russian)).toBe('incident');
        expect(agentLabelById(catalog, 'build', russian)).toBe('Race Engineer');
    });
});
