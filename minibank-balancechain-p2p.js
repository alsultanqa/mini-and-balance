// MiniBank ↔ BalanceChain – P2P Bridge (Inline Card)
// يعمل مع كرت BalanceChain – P2P Transfers فقط.
// لا يلمس منطق BalanceChain في main.js، بل يقرأ الـ globals
// (lastCatchOutPayloadStr / lastCatchOutPayloadBytes / lastCatchOutFileName)
// بعد أن ينتهي المحرك من إنشاء الـ Catch Out.

(function () {
  // يلف createCatchOut بحيث يرجّع qrText + ملف
  function ensureP2PWrapper() {
    if (typeof P2P === "undefined" || typeof P2P.createCatchOut !== "function") {
      return false;
    }
    if (P2P._miniBankWrapped) return true;

    const original = P2P.createCatchOut.bind(P2P);

    P2P.createCatchOut = async function (recipientIBAN, amountSegments, note) {
      const res = await original(recipientIBAN, amountSegments, note);
      const out = res || {};

      // حاول نقرأ الـ globals من BioVault engine
      try {
        if (typeof lastCatchOutPayloadStr === "string" && !out.qrText) {
          out.qrText = lastCatchOutPayloadStr;
        }
        if (typeof lastCatchOutPayloadBytes !== "undefined" && !out.file) {
          out.file = lastCatchOutPayloadBytes;
        }
        if (typeof lastCatchOutFileName === "string" && !out.fileName) {
          out.fileName = lastCatchOutFileName;
        }
      } catch (e) {
        console.warn("[MiniBank P2P] fallback from globals failed:", e);
      }

      return out;
    };

    P2P._miniBankWrapped = true;
    return true;
  }

  function drawQr(canvasEl, qrText) {
    if (!canvasEl || !qrText) return;
    if (typeof QRious === "undefined") return;
    new QRious({
      element: canvasEl,
      value: qrText,
      size: 160,
      level: "M"
    });
  }

  // ✅ هنا التعديل الأساسي: ربط المحرك بالـ MiniBank Auth
// -----------------------------
// engineReady – trust MiniBank session only
// -----------------------------
async function engineReady(setStatus) {
  const set = typeof setStatus === "function" ? setStatus : function () {};

  // 1) تأكد إن محرك BalanceChain P2P جاهز
  if (typeof P2P === "undefined" || typeof P2P.createCatchOut !== "function") {
    set("BalanceChain engine not ready. افتح الـ BioVault أولاً.");
    return false;
  }

  // 2) تأكد إن MiniBank user مسجّل دخول
  if (typeof state === "undefined" || !state || !state.authed) {
    set("Please sign in to MiniBank first. يرجى تسجيل الدخول إلى MiniBank.");
    return false;
  }

  // 3) لا نطلب Biometric من جديد – نثق في جلسة MiniBank الحالية
  //    فقط لوج تحذيري اختياري لو MiniBankAuth غير موجود
  if (typeof MiniBankAuth === "undefined") {
    console.warn("[MiniBank P2P] MiniBankAuth not found – trusting MiniBank session only.");
  }

  set("Ready. MiniBank session is active.");
  return true;
}

  function buildDownloadLink(linkEl, result) {
    if (!linkEl || !result) return;

    const qrText = result.qrText || "";
    const file   = result.file || null;
    const name   = result.fileName || "balancechain-transfer.cbor";

    if (file && (file instanceof Uint8Array)) {
      try {
        const blob = new Blob([file], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        linkEl.href = url;
        linkEl.download = name;
        linkEl.classList.remove("bc-hidden");
        return;
      } catch (e) {
        console.warn("[MiniBank P2P] failed to build Blob/url:", e);
      }
    }

    // fallback – hide link if no file
    linkEl.classList.add("bc-hidden");
  }

  // ============== INLINE CARD (BalanceChain – P2P Transfers) ==============
  function initInlineCard() {
    const btnOut   = document.getElementById("bcBtnCatchOut");
    const btnIn    = document.getElementById("bcBtnCatchIn");
    const panel    = document.getElementById("bcP2PPanel");
    const btnRun   = document.getElementById("bcP2PRun");
    const btnClose = document.getElementById("bcP2PClose");

    const inReceiver = document.getElementById("bcP2PReceiver");
    const inAmount   = document.getElementById("bcP2PAmount");
    const inNote     = document.getElementById("bcP2PNote");

    const resultBox  = document.getElementById("bcP2PResult");
    const dlLink     = document.getElementById("bcP2PDownload");
    const qrCanvas   = document.getElementById("bcP2PQr");

    const fileInput  = document.getElementById("bcP2PFileInput");
    const statusBox  = document.getElementById("bcP2PStatus");
    const statusText = document.getElementById("bcP2PStatusText");

    function setStatus(msg) {
      if (statusText) statusText.textContent = msg;
      if (statusBox) statusBox.classList.remove("bc-hidden");
    }
    function clearStatus() {
      if (statusBox) statusBox.classList.add("bc-hidden");
    }

    // فتح البانيل
    if (btnOut && panel) {
      btnOut.addEventListener("click", function () {
        clearStatus();
        if (!engineReady(setStatus)) return;
        panel.classList.remove("bc-hidden");
        if (resultBox) resultBox.classList.add("bc-hidden");
        if (inReceiver) inReceiver.focus();
      });
    }

    if (btnClose && panel) {
      btnClose.addEventListener("click", function () {
        panel.classList.add("bc-hidden");
        clearStatus();
      });
    }

    // تشغيل Catch Out
    if (btnRun && inReceiver && inAmount) {
      btnRun.addEventListener("click", async function () {
        clearStatus();
        if (!engineReady(setStatus)) return;

        const receiver = (inReceiver.value || "").trim();
        const amtStr   = (inAmount.value || "").trim();
        const note     = (inNote && inNote.value || "").trim();

        if (!receiver) {
          setStatus("Receiver Bio-IBAN is required.");
          return;
        }
        const amt = parseInt(amtStr, 10);
        if (!amt || amt <= 0) {
          setStatus("Amount must be > 0.");
          return;
        }

        // هنا ممكن لاحقاً نقرأ caps أو الرصيد من vaultData/SDK
        let available = 0;
        let maxPerTx  = 300;
        try {
          if (typeof vaultData !== "undefined" && vaultData && typeof vaultData.balanceSHE === "number") {
            available = vaultData.balanceSHE;
          }
        } catch (e) {
          console.warn("[MiniBank P2P] failed to read vaultData:", e);
        }

        if (!available || available <= 0) {
          setStatus("Your SHE balance is 0. لا يوجد مقاطع متاحة للإرسال.");
          return;
        }
        if (amt > available) {
          setStatus("Amount exceeds your available SHE (" + available + ").");
          return;
        }
        if (amt > maxPerTx) {
          setStatus("Amount exceeds per-transfer cap (" + maxPerTx + ").");
          return;
        }

        try {
          btnRun.disabled = true;
          btnRun.textContent = "Generating…";
          setStatus("Generating Catch Out…");

          let result = await P2P.createCatchOut(receiver, amt, note) || {};
          // fallback للـ globals لو الـ wrapper ما رجّع شيء
          if (!result.qrText && typeof lastCatchOutPayloadStr === "string") {
            result.qrText = lastCatchOutPayloadStr;
          }
          if (!result.file && typeof lastCatchOutPayloadBytes !== "undefined") {
            result.file = lastCatchOutPayloadBytes;
          }

          if (!result.qrText) {
            setStatus("Catch Out was cancelled or failed (no payload) – check biometric or caps.");
            if (resultBox) resultBox.classList.add("bc-hidden");
            return;
          }

          buildDownloadLink(dlLink, result);
          drawQr(qrCanvas, result.qrText);

          if (resultBox) resultBox.classList.remove("bc-hidden");
          setStatus("Catch Out generated successfully.");
        } catch (err) {
          console.error("[MiniBank P2P] inline createCatchOut error:", err);
          alert("فشل في إنشاء Catch Out عبر BalanceChain.");
          setStatus("Error while generating Catch Out.");
        } finally {
          btnRun.disabled = false;
          btnRun.textContent = "Generate";
        }
      });
    }

    // Import Catch In (.cbor)
    if (btnIn && fileInput) {
      btnIn.addEventListener("click", function () {
        clearStatus();
        if (!engineReady(setStatus)) return;
        fileInput.click();
      });

      fileInput.addEventListener("change", async function () {
        clearStatus();
        if (!engineReady(setStatus)) {
          this.value = "";
          return;
        }
        if (!this.files || !this.files[0]) {
          setStatus("No file selected.");
          return;
        }
        const file = this.files[0];
        try {
          const buffer = await file.arrayBuffer();
          if (typeof P2P === "undefined" || typeof P2P.importCatchIn !== "function") {
            setStatus("P2P.importCatchIn غير متوفر في المحرك.");
            return;
          }
          await P2P.importCatchIn(new Uint8Array(buffer));
          alert("تم استيراد Catch In بنجاح.");
          setStatus("Catch In imported successfully.");
        } catch (err) {
          console.error("[MiniBank P2P] inline import error:", err);
          alert("فشل في استيراد الملف، تأكد من صحته.");
          setStatus("Error while importing Catch In.");
        } finally {
          this.value = "";
        }
      });
    }
  }

  function boot() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        ensureP2PWrapper();
        initInlineCard();
      });
    } else {
      ensureP2PWrapper();
      initInlineCard();
    }
  }

  boot();
})();
