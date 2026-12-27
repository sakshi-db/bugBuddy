import * as crypto from 'crypto';
import * as vscode from 'vscode';

export function getWebviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'webview.css'));
  const audioBaseUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'audio')).toString();
  const nonce = crypto.randomBytes(16).toString('base64');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; connect-src ${webview.cspSource}; media-src ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BugBuddy</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <div id="app" class="bb-root" data-audio-base="${audioBaseUri}">
    <canvas id="scene-canvas" class="bb-canvas" aria-label="BugBuddy 3D interactive canvas"></canvas>

    <header class="bb-topbar">
      <div class="bb-wordmark" aria-label="BugBuddy">
        <span id="anger-dot" class="bb-dot" aria-hidden="true"></span>
        <span class="bb-title">BugBuddy</span>
      </div>

      <div class="bb-controls">
        <div class="bb-sound-group">
          <button
            id="sound-toggle"
            class="bb-btn"
            type="button"
            title="Mute or unmute sound"
            aria-label="Toggle sound"
            aria-pressed="true"
          >
            <svg class="bb-icon bb-icon-sound-on" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 3.2L4.8 6H2.5v4h2.3L8 12.8V3.2z" />
              <path d="M10.8 5.6a3.4 3.4 0 010 4.8" />
              <path d="M12.8 3.8a6 6 0 010 8.4" />
            </svg>
            <svg class="bb-icon bb-icon-sound-off" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 3.2L4.8 6H2.5v4h2.3L8 12.8V3.2z" />
              <path d="M11 6l3 4" />
              <path d="M14 6l-3 4" />
            </svg>
          </button>

          <input
            id="volume-slider"
            class="bb-volume"
            type="range"
            min="0"
            max="100"
            value="75"
            title="Sound volume"
            aria-label="Sound volume"
          />
        </div>

        <button
          id="inspect-btn"
          class="bb-btn"
          type="button"
          title="Toggle camera orbit to inspect angles (or right-drag anytime)"
          aria-label="Toggle inspect angle mode"
          aria-pressed="false"
        >
          <svg class="bb-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <ellipse cx="8" cy="8" rx="6" ry="3.2" />
            <path d="M8 2.5v11" />
            <circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none" />
          </svg>
        </button>

        <button
          id="reset-btn"
          class="bb-btn"
          type="button"
          title="Recenter BugBuddy and camera"
          aria-label="Reset BugBuddy"
        >
          <svg class="bb-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13 8a5 5 0 11-1.4-3.5" />
            <path d="M13 2.5v2.8h-2.8" />
          </svg>
        </button>
      </div>
    </header>

    <div id="speech-bubble" class="bb-bubble" role="status" aria-live="polite" hidden>
      <span id="speech-text" class="bb-bubble-text"></span>
    </div>

    <div id="hint-pill" class="bb-hint">
      Click to punch · Drag limbs or body to stretch &amp; throw · Right-drag to spin view
    </div>

    <div id="fallback-msg" class="bb-fallback" hidden>
      Unable to initialize 3D view in this window.
    </div>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
