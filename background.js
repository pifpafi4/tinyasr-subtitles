/* Service worker: глобальное включение/выключение субтитров, бейдж и горячая клавиша. */
'use strict';

const CONTENT_FILES = ['lib/config.js', 'lib/subtitle-state.js', 'content.js'];

async function getEnabled() {
  const { enabled } = await chrome.storage.local.get({ enabled: false });
  return !!enabled;
}

async function updateBadge(enabled) {
  try {
    await chrome.action.setBadgeText({ text: enabled ? 'ON' : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
    await chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
  } catch (_) {
    /* бейдж — не критично */
  }
}

async function injectIntoPreOpenedTab(tab) {
  // Если вкладка была открыта до установки/включения расширения, content script
  // в ней ещё не работает. После клика по иконке activeTab позволяет внедрить его.
  if (!tab || typeof tab.id !== 'number') return;
  if (tab.url && !/^https?:\/\//i.test(tab.url)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
  } catch (err) {
    // Например, страница браузера или запрет на внедрение — не мешаем переключению.
    console.warn('TinyASR: inject failed:', err && err.message);
  }
}

async function setEnabled(enabled, tab) {
  await chrome.storage.local.set({ enabled: !!enabled });
  await updateBadge(!!enabled);
  if (enabled && tab) await injectIntoPreOpenedTab(tab);
}

async function toggle(tab) {
  const enabled = await getEnabled();
  await setEnabled(!enabled, tab);
}

chrome.action.onClicked.addListener(tab => {
  toggle(tab).catch(err => console.warn('TinyASR toggle:', err));
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle-subtitles') toggle(tab).catch(err => console.warn('TinyASR command:', err));
});

chrome.runtime.onInstalled.addListener(async () => {
  const { enabled } = await chrome.storage.local.get({ enabled: false });
  await updateBadge(!!enabled);
});

chrome.runtime.onStartup.addListener(async () => {
  await updateBadge(await getEnabled());
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) updateBadge(!!changes.enabled.newValue);
});

// На случай пробуждения service worker без событий.
getEnabled().then(updateBadge).catch(() => {});
