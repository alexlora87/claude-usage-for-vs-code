import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActiveAccount, configDirId, globalConfigFile, readAccountId } from './account';

const signedIn = (accountUuid: string, organizationUuid = 'org-1') => JSON.stringify({ oauthAccount: { accountUuid, organizationUuid }, projects: {} });

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claude-usage-account-'));
  file = join(dir, '.claude.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('globalConfigFile', () => {
  it('is in CLAUDE_CONFIG_DIR when set, otherwise in the home folder', () => {
    expect(globalConfigFile({ CLAUDE_CONFIG_DIR: '/work/claude' })).toBe(join('/work/claude', '.claude.json'));
    expect(globalConfigFile({})).toBe(join(homedir(), '.claude.json'));
  });
});

describe('readAccountId', () => {
  it('tells accounts and organizations apart', () => {
    writeFileSync(file, signedIn('a'));
    const a = readAccountId(file);
    writeFileSync(file, signedIn('b'));
    const b = readAccountId(file);
    writeFileSync(file, signedIn('a', 'org-2'));
    const otherOrg = readAccountId(file);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set([a, b, otherOrg]).size).toBe(3);
  });

  it('is null when no account is signed in, undefined when the file cannot be parsed', () => {
    expect(readAccountId(file)).toBeNull();
    writeFileSync(file, JSON.stringify({ projects: {} }));
    expect(readAccountId(file)).toBeNull();
    writeFileSync(file, '{"oauthAcc');
    expect(readAccountId(file)).toBeUndefined();
  });
});

describe('ActiveAccount', () => {
  const touch = (seconds: number) => utimesSync(file, seconds, seconds);

  it('follows a change of account', () => {
    writeFileSync(file, signedIn('a'));
    const account = new ActiveAccount(file, 'fallback');
    const a = account.current();
    writeFileSync(file, signedIn('b'));
    touch(2_000_000_000);
    expect(account.current()).not.toBe(a);
    expect(account.current()).toBe(readAccountId(file));
  });

  it('uses the fallback while no account is signed in', () => {
    expect(new ActiveAccount(file, 'fallback').current()).toBe('fallback');
  });

  it('keeps the last account while the file is being rewritten', () => {
    writeFileSync(file, signedIn('a'));
    const account = new ActiveAccount(file, 'fallback');
    const a = account.current();
    writeFileSync(file, '{"oauthAcc');
    touch(2_000_000_000);
    expect(account.current()).toBe(a);
  });
});

describe('configDirId', () => {
  it('differs per config directory', () => {
    expect(configDirId('/a')).not.toBe(configDirId('/b'));
  });
});
