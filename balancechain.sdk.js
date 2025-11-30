/* BalanceChain Serial Twin SDK – Local Mock Demo
   Version: 1.6 – Deterministic IBAN per user + legacy override + debug */

window.BalanceChainSDK = {
  _ready: false,
  _lastIndex: 0,

  async init() {
    const saved = localStorage.getItem("bc_lastIndex");
    this._lastIndex = saved ? Number(saved) : 0;
    this._ready = true;
  },

  // 🔹 توليد Block Hash تجريبي
  _genHash() {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    return "bch_" + Array.from(buf)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  },

  // 🔹 توليد Serial ID منظم
  _genSerial(currency = "QAR") {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");

    this._lastIndex += 1;
    localStorage.setItem("bc_lastIndex", this._lastIndex);

    return `${currency}-SCL-${y}${m}${d}-${String(this._lastIndex).padStart(
      6,
      "0"
    )}`;
  },

  // 🔹 توليد أرقام رقمية من نص (باستخدام SHA-256)
  async _deriveDigitsFromString(source, count = 16) {
    try {
      const enc = new TextEncoder();
      const data = enc.encode(String(source));
      const hashBuf = await crypto.subtle.digest("SHA-256", data);
      const bytes = new Uint8Array(hashBuf);
      let digits = "";

      for (let i = 0; i < bytes.length && digits.length < count; i++) {
        digits += (bytes[i] % 10).toString();
      }

      while (digits.length < count) digits += "0";

      return digits.slice(0, count);
    } catch (e) {
      console.warn("BalanceChainSDK._deriveDigitsFromString fallback:", e);
      // Fallback عشوائي لو SHA-256 فشل (نادر جداً)
      let digits = "";
      while (digits.length < count) {
        digits += Math.floor(Math.random() * 10).toString();
      }
      return digits.slice(0, count);
    }
  },

  /**
   * 🔹 ensureIBAN(userId)
   *
   * - لكل userId نولّد IBAN ثابت (Deterministic)
   * - أقرب لشكل البنوك القطرية:
   *   QA + check + BANK + 16 رقم حساب
   * - نربط IBAN مع الـ vault (bioIBAN) لو كان متوفر
   * - نحفظ الكل في localStorage لتسريع الاسترجاع
   * - نتجاهل الفورمات القديم: "QA84 0000 0000 0000 xxxx"
   */
  async ensureIBAN(userId) {
    if (!userId || typeof userId !== "string") {
      throw new Error("BalanceChainSDK.ensureIBAN requires a string userId");
    }

    const cacheKey = "bc_iban_record_" + userId;

    // 1) نحاول قراءة IBAN من الكاش أولاً
    try {
      const cachedStr = localStorage.getItem(cacheKey);
      if (cachedStr) {
        const cached = JSON.parse(cachedStr);
        if (cached && cached.iban && cached.bic) {
          // 🔎 هنا نتأكد إنّه مش من الشكل القديم
          const iban = String(cached.iban);
          if (!iban.startsWith("QA84 0000 0000 0000")) {
            console.log(
              "[BalanceChainSDK] using cached IBAN for userId:",
              userId,
              "→",
              iban
            );
            return cached;
          } else {
            console.log(
              "[BalanceChainSDK] legacy IBAN detected, regenerating..."
            );
          }
        }
      }
    } catch (e) {
      console.warn("BalanceChainSDK.ensureIBAN cache read failed:", e);
    }

    // 2) لو ما في كاش صالح → نولّد من جديد
    //    نضيف suffix ثابت v2 حتى لو كان فيه إصدار قديم ما يتصادم معه
    const source = userId + "|v2-mini-iban";
    const accountDigits = await this._deriveDigitsFromString(source, 16);

    // إعدادات MiniBank التجريبية
    const countryCode = "QA";      // Qatar
    const checkDigits = "84";      // ثابتة تجريبياً (ليست خوارزمية حقيقية)
    const bankCode = "MINI";       // MiniBank بنك تجريبي
    const bic = "MINIQAQA";        // BIC تجريبي لـ MiniBank

    // QA84 + MINI + 16 رقم حساب → ثم تنسيق بمسافات كل 4 حروف
    const rawIban = countryCode + checkDigits + bankCode + accountDigits;
    const formattedIban = rawIban.replace(/(.{4})/g, "$1 ").trim();

    // 3) ربطه بالـ vault لو كان Engine شغال
    let bioIBAN = null;
    try {
      if (typeof vaultData !== "undefined" && vaultData && vaultData.bioIBAN) {
        bioIBAN = vaultData.bioIBAN;
      }
    } catch (e) {
      // لو MiniBank شغال بدون تحميل BalanceChain core ما في مشكلة
      bioIBAN = null;
    }

    const record = {
      iban: formattedIban,
      bic,
      countryCode,
      checkDigits,
      bankCode,
      accountDigits,
      bioIBAN: bioIBAN || null,
      linkedAt: Date.now()
    };

    // 4) حفظ في localStorage
    try {
      localStorage.setItem(cacheKey, JSON.stringify(record));
      if (bioIBAN) {
        const revKey =
          "bc_iban_by_bioIBAN_" + String(bioIBAN).toLowerCase();
        localStorage.setItem(
          revKey,
          JSON.stringify({
            userId,
            iban: record.iban,
            bic: record.bic,
            accountDigits: record.accountDigits
          })
        );
      }
    } catch (e) {
      console.warn("BalanceChainSDK.ensureIBAN cache write failed:", e);
    }

    console.log(
      "[BalanceChainSDK] generated IBAN for userId:",
      userId,
      "→",
      formattedIban
    );

    return record;
  },

  // 🔹 Mirror function – يعطي Serial Twin كامل
  async mirrorToMSL({ userId, direction, amount, currency, ref }) {
    if (!this._ready) await this.init();

    const serialId = this._genSerial(currency);
    const blockHash = this._genHash();

    return {
      success: true,
      serialId,
      blockHash,
      direction,
      amount,
      currency,
      ref,
      timestamp: Date.now()
    };
  }
};
