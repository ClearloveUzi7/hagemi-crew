// assets/modules/ui-store.js — Lightweight state persistence & shallow render-diff guard (< 60 lines)
(function (root) {
  const sigMap = new Map();

  function shallowHash(val) {
    let s;
    try { s = typeof val === 'string' ? val : JSON.stringify(val); } catch { return ''; }
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${s.length}:${(h >>> 0).toString(36)}`;
  }

  root.HaGemiUIStore = {
    get(key, fallback = null) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    },
    /** Returns true if data signature changed since last call for `slot`, false to skip DOM repaint. */
    hasChanged(slot, data) {
      const next = shallowHash(data);
      if (!next) return true;
      if (sigMap.get(slot) === next) return false;
      sigMap.set(slot, next);
      return true;
    },
    invalidate(slot) {
      sigMap.delete(slot);
    },
  };
})(window);
