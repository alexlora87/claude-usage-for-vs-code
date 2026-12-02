import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActiveAccount, configDirId, globalConfigFile, loginInProgress, readAccount } from './account';

const signedIn = (accountUuid: string, organizationUuid = 'org-1') => JSON.stringify({ oauthAccount: { accountUuid, organizationUuid, emailAddress: `${accountUuid}@example.com` }, projects: {} });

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

describe('readAccount', () => {
  it('tells accounts and organizations apart', () => {
    writeFileSync(file, signedIn('a'));
    const a = readAccount(file)?.id;
    writeFileSync(file, signedIn('b'));
    const b = readAccount(file)?.id;
    writeFileSync(file, signedIn('a', 'org-2'));
    const otherOrg = readAccount(file)?.id;
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set([a, b, otherOrg]).size).toBe(3);
  });

  it('keeps the email to show, when there is one', () => {
    writeFileSync(file, signedIn('a'));
    expect(readAccount(file)?.email).toBe('a@example.com');
    writeFileSync(file, JSON.stringify({ oauthAccount: { accountUuid: 'a' } }));
    expect(readAccount(file)).toEqual({ id: expect.any(String), email: undefined });
  });

  it('is undefined when no account is signed in or the file cannot be parsed', () => {
    expect(readAccount(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ projects: {} }));
    expect(readAccount(file)).toBeUndefined();
    writeFileSync(file, '{"oauthAcc');
    expect(readAccount(file)).toBeUndefined();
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
    expect(account.current()).not.toEqual(a);
    expect(account.current()).toEqual(readAccount(file));
  });

  it('uses the fallback until an account is signed in', () => {
    expect(new ActiveAccount(file, 'fallback').current()).toEqual({ id: 'fallback' });
  });

  it('keeps the last account while /login has signed it out', () => {
    writeFileSync(file, signedIn('a'));
    const account = new ActiveAccount(file, 'fallback');
    const a = account.current();
    writeFileSync(file, JSON.stringify({ projects: {} }));
    touch(2_000_000_000);
    expect(account.current()).toEqual(a);
  });

  it('keeps the last account while the file is being rewritten', () => {
    writeFileSync(file, signedIn('a'));
    const account = new ActiveAccount(file, 'fallback');
    const a = account.current();
    writeFileSync(file, '{"oauthAcc');
    touch(2_000_000_000);
    expect(account.current()).toEqual(a);
  });
});

describe('loginInProgress', () => {
  const credentials = () => join(dir, '.credentials.json');
  const at = (path: string, ms: number) => {
    writeFileSync(path, '{}');
    utimesSync(path, ms / 1000, ms / 1000);
  };
  const now = 2_000_000_000_000;

  it('is true while the credentials are newer than the account, for a short while', () => {
    at(file, now - 5000);
    at(credentials(), now - 2000);
    expect(loginInProgress(credentials(), file, now)).toBe(true);
    expect(loginInProgress(credentials(), file, now + 60_000)).toBe(false);
  });

  it('is false once the account is written, or without a credentials file', () => {
    at(credentials(), now - 5000);
    at(file, now - 2000);
    expect(loginInProgress(credentials(), file, now)).toBe(false);
    expect(loginInProgress(join(dir, 'missing'), file, now)).toBe(false);
  });
});

describe('configDirId', () => {
  it('differs per config directory', () => {
    expect(configDirId('/a')).not.toBe(configDirId('/b'));
  });
});
