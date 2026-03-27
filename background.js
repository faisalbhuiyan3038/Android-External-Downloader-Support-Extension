// background.js — Download Interceptor
// Strategy: Cancel intercepted downloads, capture the real filename
// from the browser's header resolution, then either re-download via
// browser or fire an Android intent for external apps.

// Track URLs we've chosen to let the browser handle (bypass set)
const bypassUrls = new Set();

// Track pending interceptions: downloadId -> resolved filename
// onDeterminingFilename gives us the real filename from Content-Disposition
const pendingCaptures = new Map();

// --- Phase 1: Capture the real filename via onDeterminingFilename ---
// This fires AFTER the browser resolves Content-Disposition headers,
// giving us the correct filename.
if (chrome.downloads.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
    if (pendingCaptures.has(downloadItem.id)) {
      // Store the browser-resolved filename
      pendingCaptures.set(downloadItem.id, downloadItem.filename || '');
    }
    // Don't call suggest() — we'll cancel anyway
  });
}

// --- Phase 2: Intercept downloads via onCreated ---
chrome.downloads.onCreated.addListener(async (downloadItem) => {
  const url = downloadItem.url;

  // If this URL is in the bypass set, let it through
  if (bypassUrls.has(url)) {
    bypassUrls.delete(url);
    return;
  }

  // Load settings
  const settings = await getSettings();

  // Check master toggle
  if (!settings.enabled) return;

  // Mark this download for filename capture
  pendingCaptures.set(downloadItem.id, '');

  // Wait briefly for onDeterminingFilename to fire and populate the filename
  await new Promise(r => setTimeout(r, 150));

  // Get the browser-resolved filename, fall back to our own extraction
  const resolvedFilename = pendingCaptures.get(downloadItem.id) || '';
  pendingCaptures.delete(downloadItem.id);

  // Use resolved filename first (from Content-Disposition), then downloadItem.filename, then URL
  const filename = extractFilename(resolvedFilename, downloadItem.filename, url);

  // Check file type filter
  if (settings.fileTypes) {
    const allowedExts = settings.fileTypes
      .split(',')
      .map(e => e.trim().toLowerCase().replace(/^\./, ''))
      .filter(Boolean);

    if (allowedExts.length > 0) {
      const ext = getExtension(filename);
      if (!ext || !allowedExts.includes(ext)) {
        return; // Extension not in filter list — don't intercept
      }
    }
  }

  // Check site blacklist against the tab URL
  if (settings.blacklist) {
    const blacklistedDomains = settings.blacklist
      .split('\n')
      .map(d => d.trim().toLowerCase())
      .filter(Boolean);

    if (blacklistedDomains.length > 0) {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs.length) {
          const tabHost = new URL(tabs[0].url).hostname.toLowerCase();
          if (blacklistedDomains.some(d => tabHost === d || tabHost.endsWith('.' + d))) {
            return; // Site is blacklisted
          }
        }
      } catch (e) {
        // Ignore — proceed with interception
      }
    }
  }

  // Cancel the download to prevent it from progressing
  try {
    await chrome.downloads.cancel(downloadItem.id);
  } catch (e) {
    console.warn('Could not cancel download:', e);
  }

  // Remove the cancelled entry from download history
  try {
    await chrome.downloads.erase({ id: downloadItem.id });
  } catch (e) {
    // Non-critical
  }

  // Increment total intercepted stat
  incrementStat('statsTotal');

  // Fetch cookies for authenticated downloads
  let cookieString = '';
  try {
    const cookies = await chrome.cookies.getAll({ url });
    cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  } catch (e) {
    console.warn('Could not fetch cookies:', e);
  }

  // Build the payload
  const payload = {
    url,
    filename,
    mimeType: downloadItem.mime || 'application/octet-stream',
    cookies: cookieString,
    userAgent: navigator.userAgent,
    referrer: downloadItem.referrer || ''
  };

  // If a default action is set, skip the modal
  if (settings.defaultAction === 'external') {
    // Route to external — need content script to fire the intent
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs.length) {
        await chrome.tabs.sendMessage(tabs[0].id, {
          action: 'FIRE_INTENT',
          payload
        });
      }
    } catch (e) {
      console.error('Failed to fire intent:', e);
    }
    incrementStat('statsExternal');
    return;
  }

  if (settings.defaultAction === 'browser') {
    startBrowserDownload(payload);
    incrementStat('statsBrowser');
    return;
  }

  // Default: show prompt (action === 'ask')
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (e) {
    console.warn('Could not query tabs:', e);
  }

  if (!tabs.length) return;

  try {
    const response = await chrome.tabs.sendMessage(tabs[0].id, {
      action: 'PROMPT_DOWNLOAD',
      payload
    });

    handleRouting(response, payload);
  } catch (e) {
    console.error('Failed to communicate with content script:', e);
    startBrowserDownload(payload);
  }
});

function handleRouting(response, payload) {
  if (!response) return;

  if (response.route === 'browser') {
    startBrowserDownload(payload);
    incrementStat('statsBrowser');
  } else if (response.route === 'external') {
    incrementStat('statsExternal');
  }
  // 'dismiss' route: user cancelled, nothing to do
}

function startBrowserDownload(payload) {
  bypassUrls.add(payload.url);

  chrome.downloads.download({
    url: payload.url,
    filename: payload.filename || undefined
  }, (downloadId) => {
    if (chrome.runtime.lastError) {
      console.error('Browser download failed:', chrome.runtime.lastError.message);
      bypassUrls.delete(payload.url);
    }
    setTimeout(() => bypassUrls.delete(payload.url), 5000);
  });
}

function extractFilename(resolvedFilename, rawFilename, url) {
  // Priority 1: Browser-resolved filename (from Content-Disposition header)
  if (resolvedFilename) {
    const name = getBasename(resolvedFilename);
    if (name) return name;
  }

  // Priority 2: downloadItem.filename
  if (rawFilename) {
    const name = getBasename(rawFilename);
    if (name) return name;
  }

  // Priority 3: Extract from URL path
  try {
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    const segments = pathname.split('/');
    const lastSegment = segments[segments.length - 1];
    if (lastSegment) {
      let decoded = decodeURIComponent(lastSegment);
      // Remove query strings accidentally included
      decoded = decoded.split('?')[0].split('#')[0];
      if (decoded) return decoded;
    }
  } catch (e) {
    // Invalid URL
  }

  return 'download';
}

function getBasename(filepath) {
  if (!filepath) return '';
  // Normalize separators and get the last path component
  const parts = filepath.replace(/\\/g, '/').split('/');
  const name = parts[parts.length - 1];
  // Ignore temp/placeholder names like "download" or names without extensions
  return name || '';
}

function getExtension(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return '';
  return filename.substring(dot + 1).toLowerCase();
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get({
      enabled: true,
      defaultAction: 'ask',
      fileTypes: '',
      blacklist: ''
    }, resolve);
  });
}

function incrementStat(key) {
  chrome.storage.local.get({ [key]: 0 }, (result) => {
    chrome.storage.local.set({ [key]: (result[key] || 0) + 1 });
  });
}
