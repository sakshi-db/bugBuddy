import * as vscode from 'vscode';
import { getWebviewHtml } from './webviewHtml';
import type { HostToWebviewMessage, WebviewToHostMessage } from './webview/types';

class BugBuddyPanelManager {
  public static readonly viewType = 'bugbuddy.panel';
  private panel?: vscode.WebviewPanel;
  private panelReady = false;
  private resetPending = false;

  constructor(private readonly extensionUri: vscode.Uri) {}

  public openOrReveal(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, false);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      BugBuddyPanelManager.viewType,
      'BugBuddy',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist'),
          vscode.Uri.joinPath(this.extensionUri, 'media')
        ]
      }
    );

    panel.webview.onDidReceiveMessage((message: WebviewToHostMessage) => {
      if (message.type !== 'ready') return;
      this.panelReady = true;
      if (this.resetPending) void this.sendPendingReset();
    });

    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'bugbuddy-icon.svg');

    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.panelReady = false;
        this.resetPending = false;
      }
    });

    this.panel = panel;
    panel.webview.html = getWebviewHtml(panel.webview, this.extensionUri);
  }

  public reset(): void {
    this.resetPending = true;
    this.openOrReveal();
    if (this.panelReady) void this.sendPendingReset();
  }

  private async sendPendingReset(): Promise<void> {
    const panel = this.panel;
    if (!panel || !this.panelReady || !this.resetPending) return;

    this.resetPending = false;
    const delivered = await panel.webview.postMessage({ type: 'reset' } satisfies HostToWebviewMessage);
    if (!delivered && this.panel === panel) {
      this.panelReady = false;
      this.resetPending = true;
    }
  }

  public dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const panelManager = new BugBuddyPanelManager(context.extensionUri);

  context.subscriptions.push(
    vscode.commands.registerCommand('bugbuddy.open', () => {
      panelManager.openOrReveal();
    }),
    vscode.commands.registerCommand('bugbuddy.reset', () => {
      panelManager.reset();
    }),
    { dispose: () => panelManager.dispose() }
  );
}

export function deactivate(): void {
  // Subscriptions are disposed automatically by VS Code.
}
