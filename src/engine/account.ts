import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
/** `/login` writes the credentials a few seconds before the account; a gap longer than this is a token refresh. */
const LOGIN_GAP_MS = 30_000;

/** Id used before accounts were told apart, and until one is signed in: one per Claude config directory. */
export function configDirId(configDir: string): string {
  return hash(configDir);
}

/** Claude Code keeps the signed-in account here: inside CLAUDE_CONFIG_DIR when it is set, otherwise in the home folder. */
export function globalConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
}

/** Short stable id of the signed-in account and organization, read from Claude Code's global config; undefined when there is none. */
export function readAccountId(file: string): string | undefined {
  try {
    const { accountUuid, organizationUuid } = JSON.parse(readFileSync(file, 'utf8'))?.oauthAccount ?? {};
    return typeof accountUuid === 'string' && accountUuid ? hash(`${accountUuid}:${organizationUuid ?? ''}`) : undefined;
  } catch {
    return undefined;
  }
}

const modifiedAt = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
};

/**
 * True while `/login` has written the new credentials but not yet the account they belong to:
 * a reading made then would be stored for the previous account.
 */
export function loginInProgress(credentialsFile: string, configFile: string, now: number): boolean {
  const credentials = modifiedAt(credentialsFile);
  return credentials !== undefined && now - credentials < LOGIN_GAP_MS && credentials > (modifiedAt(configFile) ?? 0);
}

/** Follows the account signed in to Claude Code, which `/login` can change while VS Code is open. */
export class ActiveAccount {
  private stamp?: string;
  private id?: string;

  constructor(
    private readonly file: string,
    /** Id used until an account is seen signed in. */
    private readonly fallback: string,
  ) {}

  /**
   * The file is parsed again only when it changes. While it names no account, the last one is kept:
   * `/login` signs the previous account out before it writes the new one.
   */
  current(): string {
    let stamp: string;
    try {
      const stats = statSync(this.file);
      stamp = `${stats.mtimeMs}:${stats.size}`;
    } catch {
      stamp = 'missing';
    }
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      this.id = readAccountId(this.file) ?? this.id;
    }
    return this.id ?? this.fallback;
  }
}
