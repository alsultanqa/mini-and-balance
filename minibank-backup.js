/* MiniBank – Backup / Restore / Reset with Anti-Tamper
 *
 * ✅ Backup و Restore على IndexedDB
 * ✅ Auto-Backup قبل Reset / Logout (يُستدعى من MiniBank core)
 * ✅ استخدام "Anchor DB" مستقل لحفظ بصمة آخر Backup
 *    حتى بعد Reset من داخل التطبيق لا يمكن استرجاع إلا آخر نسخة فقط.
 */

(function () {
  const DB_NAME = 'minibank_store';
  const DB_VERSION = 7;
  const STORES = ['profile', 'wallet', 'tx', 'family', 'insights_history'];

  // 🔐 DB خاص لتخزين Anchor آخر Backup (لا نمسحه في Reset)
  const ANCHOR_DB_NAME = 'minibank_anchor_v1';
  const ANCHOR_STORE = 'anchor';

  // handle اختياري لو حابب ترجع تستخدم File System API لاحقًا
  let backupFileHandle = null;

  // ------------------------------
  // فتح قاعدة بيانات MiniBank (بدون تحديد version)
  // ------------------------------
  function openMiniBankDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME); // بدون version لتجنّب VersionError
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
      // لا نستخدم onupgradeneeded هنا إطلاقًا – الـ schema مُدار من minibank-core.js
    });
  }

  // ------------------------------
  // Anchor DB – لحماية آخر Backup
  // ------------------------------
  function openAnchorDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(ANCHOR_DB_NAME, 1);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ANCHOR_STORE)) {
          db.createObjectStore(ANCHOR_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
    });
  }

  async function setBackupAnchor(meta) {
    if (!meta || !meta.backupId || !meta.ts) return;
    try {
      const db = await openAnchorDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(ANCHOR_STORE, 'readwrite');
        const store = tx.objectStore(ANCHOR_STORE);
        store.put({
          id: 'latest',
          backupId: meta.backupId,
          backupAt: meta.ts
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[MiniBank Anchor] setBackupAnchor error:', e);
    }
  }

  async function getBackupAnchor() {
    try {
      const db = await openAnchorDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(ANCHOR_STORE, 'readonly');
        const store = tx.objectStore(ANCHOR_STORE);
        const req = store.get('latest');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn('[MiniBank Anchor] getBackupAnchor error:', e);
      return null;
    }
  }

  async function validateBackupIsLatest(json) {
    if (!json || !json.meta || !json.meta.backupId || !json.meta.ts) {
      alert('❌ ملف النسخة الاحتياطية لا يحتوي معلومات كافية (backupId / ts).');
      return false;
    }
    const fileId = json.meta.backupId;
    const fileTs = json.meta.ts;

    const anchor = await getBackupAnchor();

    // 🔐 سياسة الأمان:
    // لو لا يوجد Anchor ⇒ نمنع الاسترجاع نهائيًا
    if (!anchor) {
      alert(
        '⚠️ لا توجد بصمة لآخر نسخة Backup على هذا الجهاز، لذلك لن يتم قبول أي ملف استرجاع.\n' +
          'هذا يحمي النظام من استرجاع نسخ قديمة بعد مسح بيانات الأمان.'
      );
      return false;
    }

    if (anchor.backupId !== fileId || anchor.backupAt !== fileTs) {
      alert(
        '⚠️ لا يمكن استيراد هذا الملف لأنه ليس آخر نسخة Backup تم حفظها على هذا الجهاز.\n' +
          'MiniBank يسمح فقط بعمل Restore لأحدث نسخة مسجّلة لمنع التلاعب برصيد المحفظة.'
      );
      return false;
    }

    return true;
  }

  // ------------------------------
  // Download بسيط كـ JSON واحد
  // ------------------------------
  function downloadSingleBackupFile(jsonData) {
    try {
      const blob = new Blob([JSON.stringify(jsonData, null, 2)], {
        type: 'application/json'
      });

      const fileName = 'minibank-backup.json';

      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        document.body.removeChild(a);
      }, 200);
    } catch (err) {
      console.error('[MiniBank Backup] download error:', err);
      alert('❌ تعذّر تنزيل ملف النسخة الاحتياطية.');
    }
  }

  // ------------------------------
  // جمع البيانات + وضع بصمة backupId
  // مع حماية من NotFoundError لو بعض الـ stores مش موجودة
  // ------------------------------
  async function collectMiniBankData(db) {
    const out = {
      meta: {
        dbName: DB_NAME,
        dbVersion: DB_VERSION,
        ts: Date.now()
      },
      stores: {}
    };

    const existingStores = Array.from(db.objectStoreNames);
    const targetStores = STORES.filter((s) => existingStores.includes(s));

    // لو ما في ولا store موجود، نرجع كائن ميتا فقط
    if (targetStores.length === 0) {
      console.warn('[MiniBank Backup] no object stores found to export');
      const ts = out.meta.ts;
      out.meta.backupId = 'mbkp_' + ts + '_' + Math.random().toString(36).slice(2, 8);
      return out;
    }

    await new Promise((resolve, reject) => {
      const tx = db.transaction(targetStores, 'readonly');
      let remaining = targetStores.length;

      tx.onerror = () => reject(tx.error);

      targetStores.forEach((storeName) => {
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => {
          out.stores[storeName] = req.result || [];
          if (--remaining === 0) resolve(true);
        };
        req.onerror = () => reject(req.error);
      });
    });

    const ts = out.meta.ts;
    out.meta.backupId = 'mbkp_' + ts + '_' + Math.random().toString(36).slice(2, 8);

    return out;
  }

  // ------------------------------
  // Backup (يدوي) – من زر Backup
  // ------------------------------
  async function exportMiniBankData() {
    try {
      const db = await openMiniBankDB();
      const out = await collectMiniBankData(db);

      // تسجيل هذه النسخة كـ آخر Backup مسموح
      await setBackupAnchor(out.meta);

      // نحفظ الملف كـ JSON واحد
      downloadSingleBackupFile(out);

      return out;
    } catch (err) {
      console.error('[MiniBank Backup] export error:', err);
      alert('❌ فشل إنشاء النسخة الاحتياطية (Backup). راجع الـ Console.');
      throw err;
    }
  }

  // Backup صامت – للاستخدام من Logout / Reset (بدون alert نجاح)
  async function exportMiniBankDataSilent() {
    try {
      const db = await openMiniBankDB();
      const out = await collectMiniBankData(db);
      await setBackupAnchor(out.meta);
      downloadSingleBackupFile(out);
      return out;
    } catch (err) {
      console.error('[MiniBank Backup] silent export error:', err);
      return null;
    }
  }

  // ------------------------------
  // Restore – يقبل آخر نسخة فقط
  // مع حماية من NotFoundError لو store ناقص
  // ------------------------------
  async function importMiniBankDataFromFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);

      if (!json || !json.meta || !json.stores) {
        alert('❌ هذا الملف لا يبدو كملف MiniBank Backup صالح.');
        return;
      }

      // 🔐 تحقق أن هذا الملف هو آخر Backup
      const allowed = await validateBackupIsLatest(json);
      if (!allowed) return;

      const db = await openMiniBankDB();
      const existingStores = Array.from(db.objectStoreNames);
      const targetStores = STORES.filter((s) => existingStores.includes(s));

      if (targetStores.length === 0) {
        alert('⚠️ لا توجد مخازن بيانات متاحة في MiniBank لاستيرادها.');
        return;
      }

      await new Promise((resolve, reject) => {
        const tx = db.transaction(targetStores, 'readwrite');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);

        targetStores.forEach((storeName) => {
          const store = tx.objectStore(storeName);
          store.clear();

          const incoming = (json.stores && json.stores[storeName]) || [];
          incoming.forEach((record) => {
            try {
              if (record && typeof record.id !== 'undefined') {
                store.put(record);
              } else if (record && record.key && record.value) {
                store.put(record.value, record.key);
              } else {
                store.put(record);
              }
            } catch (e) {
              console.warn(
                `[MiniBank Backup] مشكلة أثناء استيراد سجل في store ${storeName}`,
                e,
                record
              );
            }
          });
        });
      });

      // إعادة تسجيل نفس الـ Anchor (يظل آخر نسخة)
      await setBackupAnchor(json.meta);

      alert('✅ تم استيراد البيانات بنجاح. سيتم إعادة تحميل MiniBank الآن.');
      window.location.reload();
    } catch (err) {
      console.error('[MiniBank Backup] import error:', err);
      alert('❌ فشل استيراد الملف. تأكد من صحة ملف JSON ثم جرّب مرة أخرى.');
    }
  }

  // ------------------------------
  // Reset كامل لبيانات MiniBank فقط
  // (Anchor DB يبقى كما هو لأمان أعلى)
  // ------------------------------
  async function resetMiniBankData() {
    const ok = confirm(
      '⚠️ هذا الإجراء سيمسح جميع بيانات MiniBank من هذا المتصفح (الحساب، أفراد العائلة، الحركات، AI Insights) ولن يمكن التراجع عنه.\n\nمتأكد أنك تريد المتابعة؟'
    );
    if (!ok) return;

    try {
      const db = await openMiniBankDB();
      const existingStores = Array.from(db.objectStoreNames);
      const targetStores = STORES.filter((s) => existingStores.includes(s));

      if (targetStores.length === 0) {
        alert('⚠️ لا توجد بيانات لمسحها.');
      } else {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(targetStores, 'readwrite');
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
          targetStores.forEach((s) => tx.objectStore(s).clear());
        });
      }

      try {
        localStorage.removeItem('miniBankTheme');
      } catch (e) {}

      alert('✅ تم مسح جميع بيانات MiniBank. سيتم إعادة تحميل التطبيق الآن.');
      window.location.reload();
    } catch (err) {
      console.error('[MiniBank Backup] reset error:', err);
      alert('❌ لم نتمكّن من عمل Reset للتطبيق. راجع الـ Console.');
    }
  }

  // ------------------------------
  // ربط الأزرار
  // ------------------------------
  function wireBackupButtons() {
    const btnExport = document.getElementById('btnExportData');
    const btnImport = document.getElementById('btnImportData');
    const btnReset = document.getElementById('btnResetData');
    const fileInput = document.getElementById('importFileInput');

    // Backup يدوي
    if (btnExport) {
      btnExport.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          await exportMiniBankData();
          alert('✅ تم إنشاء نسخة احتياطية (Backup).');
        } catch (err) {}
      });
    }

    // Import
    if (btnImport && fileInput) {
      btnImport.addEventListener('click', (e) => {
        e.preventDefault();
        fileInput.click();
      });

      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (file) importMiniBankDataFromFile(file);
        fileInput.value = '';
      });
    }

    // Reset + Auto-Backup صامت
    if (btnReset) {
      btnReset.addEventListener('click', async (e) => {
        e.preventDefault();
        const go = confirm(
          'سيتم أولاً إنشاء نسخة احتياطية (Backup) من بيانات MiniBank، ثم تنفيذ Reset كامل.\n\nهل تريد المتابعة؟'
        );
        if (!go) return;

        try {
          await exportMiniBankDataSilent();
        } catch (err) {
          console.warn('[MiniBank Backup] auto-backup before reset failed:', err);
        }

        await resetMiniBankData();
      });
    }
  }

  // ------------------------------
  // واجهة عامة يستعملها minibank-core.js
  // ------------------------------
  window.MiniBankBackup = {
    exportNow: exportMiniBankDataSilent,   // Auto-backup قبل Logout
    exportAndDownload: exportMiniBankData, // Backup من زر الواجهة
    resetNow: resetMiniBankData
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireBackupButtons);
  } else {
    wireBackupButtons();
  }
})();
