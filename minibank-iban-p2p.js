// MiniBank – IBAN P2P Client
// بسيط: WebSocket hub يربط الأجهزة باستخدام IBAN كـ channel

(function () {
  const DEFAULT_URL = 'wss://your-minibank-p2p.example/ws'; // عدّلها حسب السيرفر

  const normalizeIban = (iban) => {
    if (!iban) return null;
    return String(iban).replace(/\s+/g, '').toUpperCase();
  };

  const MiniBankP2P = {
    _url: DEFAULT_URL,
    _token: null,
    _iban: null,
    _ws: null,
    _queue: [],
    _statusCb: null,
    _errorCb: null,
    _connected: false,
    _reconnectDelay: 4000,
    _reconnectTimer: null,

    init(opts = {}) {
      if (opts.url) this._url = opts.url;
      if (opts.token) this._token = opts.token;
      if (opts.iban) this._iban = normalizeIban(opts.iban);
      this._connect();
    },

    setIban(iban) {
      this._iban = normalizeIban(iban);
      // لو الكونيكشن شغال نرسل hello جديد
      if (this._connected && this._ws && this._ws.readyState === WebSocket.OPEN) {
        this._send({
          type: 'hello',
          iban: this._iban,
          token: this._token || null,
        }, true);
      }
    },

    setToken(token) {
      this._token = token || null;
      if (this._connected && this._ws && this._ws.readyState === WebSocket.OPEN) {
        this._send({
          type: 'hello',
          iban: this._iban,
          token: this._token || null,
        }, true);
      }
    },

    onStatus(cb) {
      this._statusCb = typeof cb === 'function' ? cb : null;
    },

    onError(cb) {
      this._errorCb = typeof cb === 'function' ? cb : null;
    },

    sendIbanTransfer(payload) {
      // payload: { txId, fromUserId, fromName, fromIban, toIban, amount, currency, note, ts }
      if (!payload || !payload.toIban || !payload.amount) return;
      const msg = {
        type: 'iban.transfer',
        payload: {
          ...payload,
          fromIban: normalizeIban(payload.fromIban),
          toIban: normalizeIban(payload.toIban),
        },
      };
      this._send(msg);
    },

    _connect() {
      if (!('WebSocket' in window)) {
        console.warn('MiniBankP2P: WebSocket not supported in this browser.');
        return;
      }
      if (!this._url) {
        console.warn('MiniBankP2P: No WebSocket URL configured.');
        return;
      }
      try {
        const ws = new WebSocket(this._url);
        this._ws = ws;
        this._setStatus('connecting');

        ws.onopen = () => {
          this._connected = true;
          this._setStatus('connected');
          // hello
          this._send({
            type: 'hello',
            iban: this._iban,
            token: this._token || null,
          }, true);
          // flush queue
          this._flushQueue();
        };

        ws.onmessage = (evt) => {
          this._handleMessage(evt.data);
        };

        ws.onclose = () => {
          this._connected = false;
          this._setStatus('disconnected');
          this._scheduleReconnect();
        };

        ws.onerror = (err) => {
          console.error('MiniBankP2P socket error:', err);
          this._emitError('socket-error', err);
        };
      } catch (err) {
        console.error('MiniBankP2P connect error:', err);
        this._emitError('connect-error', err);
        this._scheduleReconnect();
      }
    },

    _scheduleReconnect() {
      if (this._reconnectTimer) return;
      this._reconnectTimer = setTimeout(() => {
        this._reconnectTimer = null;
        this._connect();
      }, this._reconnectDelay);
    },

    _setStatus(status) {
      if (this._statusCb) {
        try {
          this._statusCb(status);
        } catch (e) {
          console.warn('MiniBankP2P status callback failed:', e);
        }
      }
    },

    _emitError(code, detail) {
      if (this._errorCb) {
        try {
          this._errorCb(code, detail);
        } catch (e) {
          console.warn('MiniBankP2P error callback failed:', e);
        }
      }
    },

    _send(obj, force = false) {
      const msg = JSON.stringify(obj);
      if (!this._ws || this._ws.readyState !== WebSocket.OPEN || !this._connected) {
        if (force) return;
        this._queue.push(msg);
        return;
      }
      try {
        this._ws.send(msg);
      } catch (err) {
        console.warn('MiniBankP2P send failed, queuing:', err);
        this._queue.push(msg);
      }
    },

    _flushQueue() {
      if (!this._ws || this._ws.readyState !== WebSocket.OPEN) return;
      while (this._queue.length) {
        const m = this._queue.shift();
        try {
          this._ws.send(m);
        } catch (err) {
          console.warn('MiniBankP2P flush send failed:', err);
          break;
        }
      }
    },

    _handleMessage(raw) {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'pong') return;

      if (msg.type === 'iban.transfer' && msg.payload) {
        const p = msg.payload;
        // نتأكد أن الرسالة فعلاً لنا
        const toIban = normalizeIban(p.toIban);
        if (!this._iban || !toIban || this._iban !== toIban) {
          return;
        }
        // نسلمها للكور
        try {
          if (
            window.MiniBankP2PHooks &&
            typeof window.MiniBankP2PHooks.applyIncomingIbanTransfer === 'function'
          ) {
            window.MiniBankP2PHooks.applyIncomingIbanTransfer(p);
          } else {
            console.warn('MiniBankP2P: no MiniBankP2PHooks.applyIncomingIbanTransfer found');
          }
        } catch (err) {
          console.error('MiniBankP2P: error applying incoming transfer:', err);
        }
      }
    },
  };

  // expose
  window.MiniBankP2P = MiniBankP2P;

  // auto-init بعد تحميل الصفحة (URL فقط، IBAN يتحدد لاحقاً من ensureIBAN)
  document.addEventListener('DOMContentLoaded', function () {
    try {
      if (window.MiniBankP2P) {
        window.MiniBankP2P.init({
          url: DEFAULT_URL,
          token: null, // لو عندك JWT حطه هنا لاحقاً
        });
      }
    } catch (err) {
      console.warn('MiniBankP2P auto-init failed:', err);
    }
  });
})();
