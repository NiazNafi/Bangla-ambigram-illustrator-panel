/*
 * Minimal CEP bridge.
 *
 * Adobe ships a full CSInterface.js, but this panel only needs evalScript and a
 * couple of paths, so we talk to the underlying __adobe_cep__ API directly and
 * wrap it in a promise. Drop in Adobe's CSInterface.js later if events, themes,
 * or extension-management APIs are needed.
 */
(function (global) {
  var cep = global.__adobe_cep__;

  function available() { return !!cep && typeof cep.evalScript === 'function'; }

  // Run an ExtendScript expression in the host and resolve with its string result.
  function evalScript(script) {
    return new Promise(function (resolve, reject) {
      if (!available()) {
        reject(new Error('__adobe_cep__.evalScript unavailable — not running inside CEP?'));
        return;
      }
      try {
        cep.evalScript(script, function (result) {
          // ExtendScript returns 'EvalScript error.' when the script throws at parse time.
          if (result === 'EvalScript error.') {
            reject(new Error('EvalScript error — check host/ambigram.jsx for a syntax error (ExtendScript is ES3)'));
          } else {
            resolve(result);
          }
        });
      } catch (e) { reject(e); }
    });
  }

  // Escape a JS string so it can be embedded in an ExtendScript string literal.
  function esc(s) {
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n');
  }

  function hostEnv() {
    try { return JSON.parse(cep.getHostEnvironment()); } catch (e) { return null; }
  }

  // Hand a URL or file path to the OS. Used to open the dataset sheets, which a
  // CEP panel can't show itself — it has no filesystem access of its own.
  function openURL(url) {
    try {
      if (cep && cep.util && typeof cep.util.openURLInDefaultBrowser === 'function') {
        cep.util.openURLInDefaultBrowser(url);
        return true;
      }
    } catch (e) {}
    return false;
  }

  global.CEP = {
    available: available, evalScript: evalScript, esc: esc,
    hostEnv: hostEnv, openURL: openURL,
  };
})(window);
