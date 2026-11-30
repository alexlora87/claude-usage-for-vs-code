import { t } from '@vscode/l10n';
import type { ViewState } from '../engine/scheduler';
import type { Forecasts, WindowForecast } from './forecast';
import { dateLocale } from '../shared/l10n';
import { Spend, Usage, UsageErrorKind, UsageWindow } from '../shared/types';

export type Level = 'ok' | 'warning' | 'critical';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface Thresholds {
  warning: number;
  critical: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { warning: 70, critical: 90 };

/** Uses the configured thresholds only when they are ordered; otherwise the defaults. */
export function thresholdsFrom(warning: number, critical: number): Thresholds {
  return warning > 0 && warning < critical && critical <= 100 ? { warning, critical } : DEFAULT_THRESHOLDS;
}

export function levelFor(percent: number, thresholds: Thresholds = DEFAULT_THRESHOLDS): Level {
  if (percent >= thresholds.critical) {
    return 'critical';
  }
  return percent >= thresholds.warning ? 'warning' : 'ok';
}

/** A reached spend limit is critical whatever its percent. */
export function spendLevel(spend: Spend, thresholds: Thresholds = DEFAULT_THRESHOLDS): Level {
  return spend.limitReached ? 'critical' : levelFor(spend.percent, thresholds);
}

/** `$7.29`; falls back to `7.29 XYZ` for codes Intl does not know. */
export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatSpend(spend: Spend, extended: boolean, icon: string): string {
  const [used, limit] = [formatMoney(spend.used, spend.currency), formatMoney(spend.limit, spend.currency)];
  const amounts = extended ? t('{0} of {1}', used, limit) : `${used} / ${limit}`;
  const text = `${extended ? t('Monthly Credits') : t('Credits')} ${amounts} ${icon} ${Math.round(spend.percent)}%`;
  return spend.limitReached ? `${text} · ${t('limit reached')}` : text;
}

/** Time left as `0h 7m`; for the long window `6d 21h`, and just minutes under an hour. */
export function formatRemaining(ms: number, longWindow = false): string {
  const total = Math.max(0, ms);
  const days = Math.floor(total / DAY);
  const hours = Math.floor((total % DAY) / HOUR);
  const minutes = Math.floor((total % HOUR) / MINUTE);
  if (longWindow) {
    if (days > 0) {
      return `${days}d ${hours}h`;
    }
    if (hours === 0) {
      return `${minutes}m`;
    }
  }
  return `${days * 24 + hours}h ${minutes}m`;
}

export interface WindowStyle {
  label: string;
  icon: string;
  resetsPrefix: string;
  longWindow: boolean;
}

export function formatWindow(window: UsageWindow, style: WindowStyle, now: number): string {
  let text = `${style.label} ${style.icon} ${Math.round(window.percent)}%`;
  if (window.resetsAt) {
    text += ` · ${style.resetsPrefix}${formatRemaining(window.resetsAt.getTime() - now, style.longWindow)}`;
  }
  return text;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Exact local reset time in 24-hour format, e.g. `today at 18:45` or `Fri, Oct 23 at 22:10`. */
export function formatResetTime(date: Date, now: number): string {
  const time = date.toLocaleTimeString(dateLocale('en-GB'), { hour: '2-digit', minute: '2-digit', hour12: false });
  const days = Math.round((startOfDay(date) - startOfDay(new Date(now))) / DAY);
  if (days <= 0) {
    return t('today at {0}', time);
  }
  if (days === 1 && date.getTime() - now < DAY) {
    return t('tomorrow at {0}', time);
  }
  const day = date.toLocaleDateString(dateLocale('en-US'), { weekday: 'short', month: 'short', day: 'numeric' });
  return t('{0} at {1}', day, time);
}

/** Below this time left, where a window ends up is no longer news. */
const MIN_LEFT_MS = 10 * MINUTE;

/** The pace of a window: when it fills up, or the percent it is on pace to end at when it resets. */
function pace(forecast: WindowForecast | undefined, resetsAt: Date, now: number): string | undefined {
  if (!forecast) {
    return undefined;
  }
  if ('fullAt' in forecast) {
    return forecast.fullAt > now ? t('at this pace, 100% in ~{0}', formatRemaining(forecast.fullAt - now, true)) : undefined;
  }
  // Never 100%: that would be the "fills up" line.
  return resetsAt.getTime() - now >= MIN_LEFT_MS ? t('on pace to end at ~{0}%', Math.min(99, Math.round(forecast.endPercent))) : undefined;
}

/** The lines of a window: its label over a bullet per detail. */
function windowLines(label: string, resetsAt: Date, forecast: WindowForecast | undefined, now: number): string[] {
  const paceText = pace(forecast, resetsAt, now);
  return [label, `• ${t('resets {0}', formatResetTime(resetsAt, now))}`, ...(paceText ? [`• ${paceText}`] : [])];
}

/** Markdown for the hover: one line per window, joined with a hard line break. */
export function formatTooltip(usage: Usage, now: number, forecasts: Forecasts = {}): string | undefined {
  const lines: string[] = [];
  if (usage.session?.resetsAt) {
    lines.push(...windowLines(t('Session (5hr)'), usage.session.resetsAt, forecasts.session, now));
  }
  if (usage.weekly?.resetsAt) {
    lines.push(...windowLines(t('Weekly (7 day)'), usage.weekly.resetsAt, forecasts.weekly, now));
  }
  if (usage.spend) {
    const { used, limit, currency, percent, limitReached } = usage.spend;
    const remaining = formatMoney(Math.max(0, limit - used), currency);
    lines.push(t('Monthly Credits'));
    lines.push(`• ${t('{0} of {1}', formatMoney(used, currency), formatMoney(limit, currency))}${limitReached ? ` · ${t('limit reached')}` : ''}`);
    lines.push(`• ${t('{0} remaining · {1}% used', remaining, percent.toFixed(1))}`);
    if (forecasts.spend !== undefined && forecasts.spend > now && !limitReached) {
      lines.push(`• ${t('at this pace, the limit is reached in ~{0}', formatRemaining(forecasts.spend - now, true))}`);
    }
  }
  return lines.length ? lines.join('  \n') : undefined;
}

/** A function, not a constant: the texts follow the display language set at activation. */
function errorText(kind: UsageErrorKind): string {
  const texts: Record<UsageErrorKind, string> = {
    'no-credentials': t('Sign in to Claude Code'),
    'token-expired': t('Open Claude Code'),
    unauthorized: t('Sign in again'),
    'rate-limited': t('Rate limited'),
    offline: t('Offline'),
    unknown: t('Error'),
  };
  return texts[kind];
}

/** One status bar item: VS Code caps each item's width, so the spend gets its own beside the windows. */
export interface StatusItem {
  text: string;
  level: Level;
}

export interface StatusView {
  items: StatusItem[];
  tooltip?: string;
}

export const PREFIX = '$(sparkle) Claude Usage';

export type WindowsOption = 'both' | 'session' | 'weekly';

export interface ViewOptions {
  extended: boolean;
  showSpend: boolean;
  windows: WindowsOption;
  thresholds: Thresholds;
  forecasts?: Forecasts;
  /** When the notifications are muted until, if they are. */
  mutedUntil?: number;
}

/** The usage the settings let the user see: selected windows, and the spend unless hidden. */
export function visibleUsage(usage: Usage, options: Pick<ViewOptions, 'windows' | 'showSpend'>): Usage {
  return {
    session: options.windows === 'weekly' ? undefined : usage.session,
    weekly: options.windows === 'session' ? undefined : usage.weekly,
    spend: options.showSpend ? usage.spend : undefined,
  };
}

/** The usage as one plain line to paste somewhere, or undefined when the settings leave nothing to show. */
export function formatSummary(usage: Usage, options: Pick<ViewOptions, 'windows' | 'showSpend'>, now: number): string | undefined {
  const { session, weekly, spend } = visibleUsage(usage, options);
  // A window whose reset has passed is an old reading: its percent says nothing about now.
  const current = (w: UsageWindow | undefined) => (w && !(w.resetsAt && w.resetsAt.getTime() <= now) ? w : undefined);
  const window = (label: string, w: UsageWindow, longWindow: boolean) =>
    `${label} ${Math.round(w.percent)}%${w.resetsAt ? ` · ${t('resets in {0}', formatRemaining(w.resetsAt.getTime() - now, longWindow))}` : ''}`;
  const [currentSession, currentWeekly] = [current(session), current(weekly)];
  const parts = [
    currentSession ? window(t('Session (5hr)'), currentSession, false) : undefined,
    currentWeekly ? window(t('Weekly (7 day)'), currentWeekly, true) : undefined,
    spend
      ? `${t('Monthly Credits')} ${t('{0} of {1}', formatMoney(spend.used, spend.currency), formatMoney(spend.limit, spend.currency))} (${Math.round(spend.percent)}%)${spend.limitReached ? ` · ${t('limit reached')}` : ''}`
      : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length ? parts.join(' | ') : undefined;
}

/** Builds everything the status bar shows from the current state. */
export function buildView(state: ViewState, options: ViewOptions, icon: (percent: number) => string, now: number): StatusView {
  const { extended } = options;
  if (!state.usage) {
    if (state.error) {
      return { items: [{ text: `${PREFIX}: ${errorText(state.error.kind)}`, level: 'ok' }], tooltip: errorTooltip(state, now) };
    }
    return { items: [{ text: `${PREFIX}: ${t('loading…')}`, level: 'ok' }] };
  }

  const usage = visibleUsage(state.usage, options);
  const { session, weekly, spend } = usage;
  const { thresholds } = options;
  const items: StatusItem[] = [];
  const resetsPrefix = extended ? `${t('Resets in')} ` : '';
  const windows: string[] = [];
  if (session) {
    windows.push(formatWindow(session, { label: extended ? t('Session (5hr)') : '5h', icon: icon(session.percent), resetsPrefix, longWindow: false }, now));
  }
  if (weekly) {
    windows.push(formatWindow(weekly, { label: extended ? t('Weekly (7 day)') : '7d', icon: icon(weekly.percent), resetsPrefix, longWindow: true }, now));
  }
  if (windows.length) {
    const percents = [session, weekly].flatMap((w) => (w ? [w.percent] : []));
    items.push({ text: windows.join(' | '), level: levelFor(Math.max(...percents), thresholds) });
  }
  if (spend) {
    items.push({ text: formatSpend(spend, extended, icon(spend.percent)), level: spendLevel(spend, thresholds) });
  }
  if (!items.length) {
    items.push({ text: state.usage.spend ? t('spend hidden') : t('no data'), level: 'ok' });
  }

  // Each item stands alone in the bar, so each carries the stale mark.
  const marked = items.map((item, i) => ({ ...item, text: `${i === 0 ? `${PREFIX} · ` : ''}${state.stale ? '~' : ''}${item.text}` }));
  const muted = options.mutedUntil !== undefined && options.mutedUntil > now ? t('Notifications muted until {0}', formatResetTime(new Date(options.mutedUntil), now)) : undefined;
  const tooltip = [formatTooltip(usage, now, options.forecasts), muted, state.stale ? errorTooltip(state, now) : undefined]
    .filter(Boolean)
    .join('\n\n') || undefined;
  return { items: marked, tooltip };
}

function errorTooltip(state: ViewState, now: number): string | undefined {
  if (!state.error) {
    return undefined;
  }
  let text = state.error.message;
  if (state.retryAt) {
    const seconds = Math.max(1, Math.ceil((state.retryAt - now) / 1000));
    text += `  \n${t('Retrying in {0}', seconds >= 60 ? `${Math.ceil(seconds / 60)}m` : `${seconds}s`)}`;
  }
  return text;
}
