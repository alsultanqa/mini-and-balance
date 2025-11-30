// بسيط جداً – NOT for production بدون TLS و Auth
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

const clients = new Map(); // ws -> { iban, token }

function normalizeIban(i) {
  if (!i) return null;
  return String(i).replace(/\s+/g, '').toUpperCase();
}

wss.on('connection', (ws) => {
  clients.set(ws, { iban: null, token: null });

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === 'hello') {
      const iban = normalizeIban(msg.iban);
      clients.set(ws, { iban, token: msg.token || null });
      ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }

    if (msg.type === 'iban.transfer' && msg.payload) {
      const p = msg.payload;
      const toIban = normalizeIban(p.toIban);

      // ابحث عن كل سوكت مشترك بنفس الـ IBAN
      for (const [client, meta] of clients.entries()) {
        if (client.readyState !== WebSocket.OPEN) continue;
        if (!meta.iban) continue;
        if (normalizeIban(meta.iban) !== toIban) continue;

        client.send(JSON.stringify({
          type: 'iban.transfer',
          payload: p
        }));
      }
      return;
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
  });

  ws.on('error', () => {
    clients.delete(ws);
  });
});

console.log('MiniBank P2P relay listening on port', PORT);
