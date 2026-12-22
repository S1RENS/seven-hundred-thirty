// localStorage with a key prefix; every access can throw (private windows,
// blocked storage), and the book must still read without it.
(function (G) {
  const PREFIX = '730:';
  const Store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(PREFIX + key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set(key, value) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) {} },
    del(key) { try { localStorage.removeItem(PREFIX + key); } catch (e) {} },
  };
  G.Store = Store;
  if (typeof module !== 'undefined') module.exports = Store;
})(globalThis);
