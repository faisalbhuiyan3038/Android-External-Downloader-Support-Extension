// popup.js — Settings logic

const DEFAULTS = {
  enabled: true,
  defaultAction: 'ask',    // 'ask' | 'external' | 'browser'
  fileTypes: '',            // comma-separated extensions
  blacklist: '',            // newline-separated domains
  statsTotal: 0,
  statsExternal: 0,
  statsBrowser: 0
};

// --- DOM refs ---
const toggleEnabled = document.getElementById('toggle-enabled');
const radioButtons = document.querySelectorAll('input[name="defaultAction"]');
const fileTypesInput = document.getElementById('file-types');
const blacklistInput = document.getElementById('blacklist');
const statTotal = document.getElementById('stat-total');
const statExternal = document.getElementById('stat-external');
const statBrowser = document.getElementById('stat-browser');
const resetStatsBtn = document.getElementById('reset-stats');
const saveIndicator = document.getElementById('save-indicator');
const popupEl = document.querySelector('.popup');

// --- Load settings ---
chrome.storage.local.get(DEFAULTS, (settings) => {
  toggleEnabled.checked = settings.enabled;
  updateDisabledState(settings.enabled);

  radioButtons.forEach(r => {
    r.checked = (r.value === settings.defaultAction);
  });

  fileTypesInput.value = settings.fileTypes;
  blacklistInput.value = settings.blacklist;

  statTotal.textContent = settings.statsTotal;
  statExternal.textContent = settings.statsExternal;
  statBrowser.textContent = settings.statsBrowser;
});

// --- Save helpers ---
function save(key, value) {
  chrome.storage.local.set({ [key]: value }, flashSaved);
}

function flashSaved() {
  saveIndicator.classList.add('show');
  setTimeout(() => saveIndicator.classList.remove('show'), 1200);
}

function updateDisabledState(enabled) {
  popupEl.classList.toggle('disabled', !enabled);
}

// --- Event listeners ---
toggleEnabled.addEventListener('change', () => {
  const enabled = toggleEnabled.checked;
  save('enabled', enabled);
  updateDisabledState(enabled);
});

radioButtons.forEach(radio => {
  radio.addEventListener('change', () => {
    if (radio.checked) {
      save('defaultAction', radio.value);
    }
  });
});

let fileTypeTimer;
fileTypesInput.addEventListener('input', () => {
  clearTimeout(fileTypeTimer);
  fileTypeTimer = setTimeout(() => {
    save('fileTypes', fileTypesInput.value.trim());
  }, 400);
});

let blacklistTimer;
blacklistInput.addEventListener('input', () => {
  clearTimeout(blacklistTimer);
  blacklistTimer = setTimeout(() => {
    save('blacklist', blacklistInput.value.trim());
  }, 400);
});

resetStatsBtn.addEventListener('click', () => {
  chrome.storage.local.set({
    statsTotal: 0,
    statsExternal: 0,
    statsBrowser: 0
  }, () => {
    statTotal.textContent = '0';
    statExternal.textContent = '0';
    statBrowser.textContent = '0';
    flashSaved();
  });
});
