// content.js — Download Prompt UI & Intent Launcher

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'PROMPT_DOWNLOAD') {
    showModal(message.payload, sendResponse);
    return true; // Keep message channel open for async response
  }

  if (message.action === 'FIRE_INTENT') {
    fireIntent(message.payload);
    sendResponse({ ok: true });
  }
});

function showModal(payload, sendResponse) {
  // Remove any existing overlay (handles rapid successive downloads)
  const existing = document.getElementById('idp-overlay');
  if (existing) existing.remove();

  let responded = false;
  function respond(route) {
    if (responded) return;
    responded = true;
    sendResponse({ route });
  }

  // --- Build the overlay ---
  const overlay = document.createElement('div');
  overlay.id = 'idp-overlay';
  overlay.style.cssText = `
    position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
    background: rgba(0,0,0,0.75); display: flex; align-items: center;
    justify-content: center; z-index: 2147483647; font-family: -apple-system, sans-serif;
    animation: idp-fadein 0.15s ease-out;
  `;

  // Inject keyframe animation
  if (!document.getElementById('idp-styles')) {
    const style = document.createElement('style');
    style.id = 'idp-styles';
    style.textContent = `
      @keyframes idp-fadein { from { opacity: 0; } to { opacity: 1; } }
      @keyframes idp-slideup { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
    `;
    document.head.appendChild(style);
  }

  // --- Modal box ---
  const box = document.createElement('div');
  box.style.cssText = `
    background: #1e1e1e; padding: 24px; border-radius: 16px;
    width: 85%; max-width: 400px; color: white; text-align: center;
    box-shadow: 0 12px 40px rgba(0,0,0,0.6);
    animation: idp-slideup 0.2s ease-out;
  `;

  // Title
  const title = document.createElement('h3');
  title.textContent = 'Download Intercepted';
  title.style.cssText = 'margin: 0 0 12px 0; font-size: 18px; font-weight: 600;';

  // Filename display
  const fileInfo = document.createElement('p');
  fileInfo.textContent = payload.filename || 'Unknown file';
  fileInfo.style.cssText = `
    margin: 0 0 20px 0; font-size: 13px; opacity: 0.7;
    word-break: break-all; line-height: 1.4;
    max-height: 3.5em; overflow: hidden;
  `;

  // --- Buttons ---
  const btnContainer = document.createElement('div');
  btnContainer.style.cssText = 'display: flex; flex-direction: column; gap: 10px;';

  const extBtn = createButton('🚀  ADM / 1DM', '#4CAF50', '#45a049');
  const brwBtn = createButton('🌐  Browser Download', '#555', '#666');
  const cancelBtn = createButton('✕  Cancel', 'transparent', 'rgba(255,255,255,0.1)');
  cancelBtn.style.color = 'rgba(255,255,255,0.5)';
  cancelBtn.style.fontSize = '14px';

  btnContainer.appendChild(extBtn);
  btnContainer.appendChild(brwBtn);
  btnContainer.appendChild(cancelBtn);

  box.appendChild(title);
  box.appendChild(fileInfo);
  box.appendChild(btnContainer);
  overlay.appendChild(box);
  document.body.appendChild(overlay);

  // --- Event handlers ---
  extBtn.addEventListener('click', () => {
    removeOverlay();
    fireIntent(payload);
    respond('external');
  });

  brwBtn.addEventListener('click', () => {
    removeOverlay();
    respond('browser');
  });

  cancelBtn.addEventListener('click', () => {
    removeOverlay();
    respond('dismiss');
  });

  // Tap on backdrop to dismiss
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      removeOverlay();
      respond('dismiss');
    }
  });

  function removeOverlay() {
    overlay.remove();
  }
}

function createButton(text, bg, hoverBg) {
  const btn = document.createElement('button');
  btn.textContent = text;
  btn.style.cssText = `
    width: 100%; padding: 14px; border: none; border-radius: 10px;
    font-size: 15px; font-weight: 600; cursor: pointer;
    background: ${bg}; color: white;
    transition: background 0.15s ease;
  `;
  btn.addEventListener('mouseenter', () => btn.style.background = hoverBg);
  btn.addEventListener('mouseleave', () => btn.style.background = bg);
  // Touch feedback for mobile
  btn.addEventListener('touchstart', () => btn.style.background = hoverBg, { passive: true });
  btn.addEventListener('touchend', () => btn.style.background = bg, { passive: true });
  return btn;
}

// --- Intent Execution ---
function fireIntent(payload) {
  try {
    const urlObj = new URL(payload.url);
    const scheme = urlObj.protocol.replace(':', '');
    const urlWithoutScheme = payload.url.replace(/^https?:\/\//, '');

    const mimeType = payload.mimeType || 'application/octet-stream';

    // Build intent extras — use the standard Android extras that download
    // managers (ADM, 1DM, etc.) recognize for setting the filename
    const extras = [];
    if (payload.filename) {
      // Standard Android title extra
      extras.push(`S.android.intent.extra.TITLE=${encodeURIComponent(payload.filename)}`);
      // ADM/1DM specific filename extra
      extras.push(`S.title=${encodeURIComponent(payload.filename)}`);
      extras.push(`S.filename=${encodeURIComponent(payload.filename)}`);
      // Content-Disposition header simulation (some managers parse this)
      extras.push(`S.Content-Disposition=${encodeURIComponent('attachment; filename="' + payload.filename + '"')}`);
    }
    if (payload.cookies) extras.push(`S.Cookie=${encodeURIComponent(payload.cookies)}`);
    if (payload.userAgent) extras.push(`S.UserAgent=${encodeURIComponent(payload.userAgent)}`);
    if (payload.referrer) extras.push(`S.Referer=${encodeURIComponent(payload.referrer)}`);

    const extrasStr = extras.length ? extras.join(';') + ';' : '';

    // Construct Android intent URI
    const intentUrl = `intent://${urlWithoutScheme}#Intent;scheme=${scheme};action=android.intent.action.VIEW;type=${mimeType};${extrasStr}end`;

    // Use hidden iframe to trigger the OS intent picker
    let iframe = document.getElementById('idp-intent-frame');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'idp-intent-frame';
      iframe.style.display = 'none';
      document.body.appendChild(iframe);
    }
    iframe.src = intentUrl;

  } catch (e) {
    console.error('Intent Downloader: Invalid URL for intent mapping', e);
  }
}
