import * as vscode from 'vscode';
import { ViewState } from '../engine/scheduler';
import { Forecasts } from './forecast';
import { buildView, Level } from './format';
import { iconFor } from './icons';
import { readIconStyle, readOptions } from './settings';

const BACKGROUNDS: Record<Level, vscode.ThemeColor | undefined> = {
  ok: undefined,
  warning: new vscode.ThemeColor('statusBarItem.warningBackground'),
  critical: new vscode.ThemeColor('statusBarItem.errorBackground'),
};

/** At most one item per segment: session, weekly and spend. */
const MAX_ITEMS = 3;

export class StatusBar implements vscode.Disposable {
  // On the right, a higher priority sits further left, so the items keep their order.
  private readonly items = Array.from({ length: MAX_ITEMS }, (_, i) => {
    const item = vscode.window.createStatusBarItem(`claudeUsage.status${i}`, vscode.StatusBarAlignment.Right, 100 - i);
    item.name = 'Claude Usage';
    item.command = 'claudeUsage.showMenu';
    return item;
  });
  private state: ViewState = { stale: false, loading: true };
  private forecasts: Forecasts = {};

  constructor(private readonly mutedUntil: () => number | undefined) {
    this.render();
  }

  update(state: ViewState, forecasts: Forecasts): void {
    this.state = state;
    this.forecasts = forecasts;
    this.render();
  }

  /** Re-renders with the last state, e.g. after the extendedView setting changes. */
  render(): void {
    const style = readIconStyle();
    const view = buildView(this.state, { ...readOptions(this.forecasts), mutedUntil: this.mutedUntil() }, (percent) => iconFor(percent, style), Date.now());
    const tooltip = view.tooltip ? new vscode.MarkdownString(view.tooltip) : undefined;
    this.items.forEach((item, i) => {
      const segment = view.items[i];
      if (!segment) {
        item.hide();
        return;
      }
      item.text = segment.text;
      item.tooltip = tooltip;
      item.backgroundColor = BACKGROUNDS[segment.level];
      item.show();
    });
  }

  dispose(): void {
    this.items.forEach((item) => item.dispose());
  }
}
