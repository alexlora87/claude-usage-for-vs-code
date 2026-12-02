import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** Id used before accounts were told apart, and when none is signed in: one per Claude config directory. */
export function configDirId(configDir: string): string {
  return hash(configDir);
}

/** Claude Code keeps the signed-in account here: inside CLAUDE_CONFIG_DIR when it is set, otherwise in the home folder. */
export function globalConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
}

/**
 * Short stable id of the signed-in account and organization, read from Claude Code's global config.
 * Null when no account is signed in; undefined when the file cannot be read or parsed now.
 */
export function readAccountId(file: string): string | null | undefined {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
  const { accountUuid, organizationUuid } = config?.oauthAccount ?? {};
  return typeof accountUuid === 'string' && accountUuid ? hash(`${accountUuid}:${organizationUuid ?? ''}`) : null;
}

/** Follows the account signed in to Claude Code, which `/login` can change while VS Code is open. */
export class ActiveAccount {
  private stamp?: string;
  private id?: string;

  constructor(
    private readonly file: string,
    /** Id used while no account is signed in. */
    private readonly fallback: string,
  ) {}

  /** The file is parsed again only when it changes; while it cannot be read, the last id is kept. */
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
      const id = readAccountId(this.file);
      this.id = id === undefined ? this.id : (id ?? this.fallback);
    }
    return this.id ?? this.fallback;
  }
}
