// MiniBank Unified Biometric Session Layer
// -------------------------------------
// This file sits *after* minibank-core.js and exposes a single source of truth
// for biometric sessions that BalanceChain (and any other module) can consume.
// It does NOT change how WebAuthn works; it just tracks timestamps and
// provides helpers like MiniBankAuth.isFreshBiometric(...).
//
// Usage:
//  - Include this file in index.html AFTER minibank-core.js.
//  - BalanceChain / P2P modules can call MiniBankAuth.isFreshBiometric()
//    or MiniBankAuth.requireFreshBiometric() before sensitive operations.

(function () {
  if (typeof window === 'undefined' || typeof state === 'undefined') {
    return;
  }

  // Ensure auth container on the shared state
  if (!state.auth) {
    state.auth = {
      authed: !!state.authed,
      method: null,             // 'bio' | 'pin' | null
      lastBiometricAt: null,    // ms since epoch
      sessionId: null,          // random UUID per biometric session
      deviceId: null            // optional device fingerprint (if you add one later)
    };
  }

  var AUTH_MAX_IDLE_MS = 5 * 60 * 1000; // 5 minutes by default

  function generateSessionId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  var MiniBankAuth = {
    markBiometricSuccess: function (method) {
      if (!state.auth) state.auth = {};
      state.authed = true;
      state.auth.authed = true;
      state.auth.method = method || 'bio';
      state.auth.lastBiometricAt = Date.now();
      if (!state.auth.sessionId) {
        state.auth.sessionId = generateSessionId();
      }
    },
    isFreshBiometric: function (maxAgeMs) {
      if (!state.auth || !state.auth.lastBiometricAt) return false;
      var maxMs = typeof maxAgeMs === 'number' && maxAgeMs > 0 ? maxAgeMs : AUTH_MAX_IDLE_MS;
      var now = Date.now();
      return (now - state.auth.lastBiometricAt) <= maxMs;
    },
    getLastBiometric: function () {
      return state.auth ? state.auth.lastBiometricAt || null : null;
    },
    // Optional: force a fresh biometric by delegating to MiniBank's own signInBio
    requireFreshBiometric: async function (reason, maxAgeMs) {
      if (MiniBankAuth.isFreshBiometric(maxAgeMs)) return true;
      // If we don't have a biometric credential, we can't re-challenge
      if (!state.user || !state.user.credId || !('credentials' in navigator)) {
        return false;
      }
      // Reuse the existing signInBio flow if available
      if (typeof window.signInBio === 'function') {
        try {
          // signInBio will show its own messages / UI
          await window.signInBio();
          return MiniBankAuth.isFreshBiometric(maxAgeMs);
        } catch (e) {
          console.error('[MiniBankAuth] requireFreshBiometric failed via signInBio:', e);
          return false;
        }
      }
      return false;
    }
  };

  // Expose globally
  window.MiniBankAuth = MiniBankAuth;

  // ---- Patch createOwnerWithBio & signInBio to mark biometric success ----

  if (typeof window.createOwnerWithBio === 'function') {
    var _origCreateOwnerWithBio = window.createOwnerWithBio;
    window.createOwnerWithBio = async function (userMeta) {
      var result = await _origCreateOwnerWithBio(userMeta);
      // Owner creation *always* implies a fresh biometric or PIN verification
      if (state.authed) {
        MiniBankAuth.markBiometricSuccess(state.user && state.user.credId ? 'bio-create' : 'pin-create');
      }
      return result;
    };
  }

const _origSignInBio = window.signInBio;
window.signInBio = async function() {
  const result = await _origSignInBio();

  if (state.authed && state.user && state.user.id) {
     MiniBankAuth.markBiometricSuccess('bio-signin');
     const bcw = await getDb('bcWallet', state.user.id);
     state.bcWallet = bcw || null;
  }

  return result;
};

})();
