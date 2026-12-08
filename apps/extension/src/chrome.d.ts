/** The few extension APIs Qash Orders uses, in both Chrome and Firefox (the `chrome` namespace). */
declare namespace chrome.storage.local {
  function get(keys: string | string[], callback: (items: Record<string, unknown>) => void): void;
  function set(items: Record<string, unknown>, callback?: () => void): void;
}
declare namespace chrome.runtime {
  const id: string | undefined;
  function getManifest(): { version: string };
}
