/* MiniBank × BalanceChain Bridge – Full Cards
 * يقرأ من vaultData في main.js ويعرض:
 * - Bio-IBAN (0x address)
 * - SHE Segments
 * - TVM
 * - HI / AI
 * - Last Serial / Activity / Updated
 */

(function () {
  function getVaultSnapshot() {
    try {
      if (typeof vaultData === 'undefined' || !vaultData) {
        return null;
      }

      const segPerTvm =
        (typeof SEGMENTS_PER_TVM !== 'undefined' && SEGMENTS_PER_TVM) || 12;
      const yearlyCap =
        (typeof YEARLY_CAP_TVM !== 'undefined' && YEARLY_CAP_TVM) || 900;

      const she = Number(vaultData.balanceSHE || 0);
      const tvmRaw = she / segPerTvm;
      const tvm = Math.round(tvmRaw * 100) / 100;

      const bioIBAN = vaultData.bioIBAN || null;

      const txs = Array.isArray(vaultData.transactions)
        ? vaultData.transactions.slice()
        : [];

      let lastTx = null;
      let inCount = 0;
      let outCount = 0;

      if (txs.length) {
        txs.sort(function (a, b) {
          return (b.timestamp || 0) - (a.timestamp || 0);
        });
        lastTx = txs[0];
        txs.forEach(function (tx) {
          const st = String(tx.status || '').toLowerCase();
          if (st === 'received' || st === 'incoming') inCount++;
          if (st === 'sent' || st === 'outgoing') outCount++;
        });
      }

      const norm = Math.max(0, Math.min(1, tvm / yearlyCap));
      const aiPercent = Math.round(20 + norm * 60);
      const hiPercent = 100 - aiPercent;

      let lastSerial = '—';
      if (
        typeof vaultData.nextSegmentIndex === 'number' &&
        vaultData.nextSegmentIndex > 0
      ) {
        lastSerial = 'SEG-' + (vaultData.nextSegmentIndex - 1);
      }

      let lastDir = '—';
      let lastTs = null;
      if (lastTx) {
        const st = String(lastTx.status || '').toLowerCase();
        if (st === 'received' || st === 'incoming') lastDir = 'Incoming';
        else if (st === 'sent' || st === 'outgoing') lastDir = 'Outgoing';
        else lastDir = lastTx.status || '—';
        lastTs = lastTx.timestamp || null;
      }

      return {
        bioIBAN,
        she,
        tvm,
        hi: hiPercent,
        ai: aiPercent,
        lastSerial,
        inCount,
        outCount,
        lastDir,
        lastTs
      };
    } catch (e) {
      console.warn('[BC Bridge] snapshot error:', e);
      return null;
    }
  }

  function formatTs(ts) {
    if (!ts) return '—';
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleString();
    } catch (e) {
      return '—';
    }
  }

  function updateBcCards() {
    const snap = getVaultSnapshot();

    const statusEls = document.querySelectorAll('[data-bc-status]');
    const bioIbanEls = document.querySelectorAll('[data-bc-bioiban]');
    const segEls = document.querySelectorAll('[data-bc-segments]');
    const tvmEls = document.querySelectorAll('[data-bc-tvm]');
    const hiEls = document.querySelectorAll('[data-bc-hi]');
    const aiEls = document.querySelectorAll('[data-bc-ai]');
    const lastSerialEls = document.querySelectorAll('[data-bc-last-serial]');
    const lastDirEls = document.querySelectorAll('[data-bc-last-dir]');
    const inOutEls = document.querySelectorAll('[data-bc-in-out]');
    const lastTsEls = document.querySelectorAll('[data-bc-last-ts]');

    if (!snap) {
      statusEls.forEach(function (el) {
        el.textContent = 'Engine not loaded';
      });
      bioIbanEls.forEach(function (el) {
        el.textContent = '—';
      });
      segEls.forEach(function (el) {
        el.textContent = '0';
      });
      tvmEls.forEach(function (el) {
        el.textContent = '0 TVM';
      });
      hiEls.forEach(function (el) {
        el.textContent = '—';
      });
      aiEls.forEach(function (el) {
        el.textContent = '—';
      });
      lastSerialEls.forEach(function (el) {
        el.textContent = '—';
      });
      lastDirEls.forEach(function (el) {
        el.textContent = '—';
      });
      inOutEls.forEach(function (el) {
        el.textContent = '0 in / 0 out';
      });
      lastTsEls.forEach(function (el) {
        el.textContent = '—';
      });
      return;
    }

    const linked = !!snap.bioIBAN;
    const statusText = linked ? 'Active' : 'Vault not initialized';

    statusEls.forEach(function (el) {
      el.textContent = statusText;
    });
    bioIbanEls.forEach(function (el) {
      el.textContent = snap.bioIBAN || '—';
    });
    segEls.forEach(function (el) {
      el.textContent = String(snap.she || 0);
    });
    tvmEls.forEach(function (el) {
      const val = Number(snap.tvm || 0);
      const txt = isNaN(val) ? '0 TVM' : val.toFixed(2) + ' TVM';
      el.textContent = txt;
    });
    hiEls.forEach(function (el) {
      el.textContent = String(snap.hi) + '% HI';
    });
    aiEls.forEach(function (el) {
      el.textContent = String(snap.ai) + '% AI';
    });
    lastSerialEls.forEach(function (el) {
      el.textContent = snap.lastSerial || '—';
    });
    lastDirEls.forEach(function (el) {
      el.textContent = snap.lastDir || '—';
    });
    inOutEls.forEach(function (el) {
      el.textContent =
        String(snap.inCount || 0) +
        ' in / ' +
        String(snap.outCount || 0) +
        ' out';
    });
    lastTsEls.forEach(function (el) {
      el.textContent = formatTs(snap.lastTs);
    });
  }

  function bootBridge() {
    updateBcCards();
    setInterval(updateBcCards, 5000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootBridge);
  } else {
    bootBridge();
  }
})();
