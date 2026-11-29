import { screen, subscriptions, track, withinBudget } from "./subscriptions.ts";

const HANDSHAKE_TIMEOUT_MS = 5_000;
const LIFETIME_MS = 120_000;

export async function proxyWebSocket(upstream: string, origin: string): Promise<Response | null> {
  const controller = new AbortController();
  const handshake = setTimeout(() => controller.abort(), HANDSHAKE_TIMEOUT_MS);
  const response = await fetch(upstream, {
    headers: { upgrade: "websocket", origin },
    signal: controller.signal,
  }).finally(() => clearTimeout(handshake));
  const remote = response.webSocket;
  if (!remote) {
    await response.body?.cancel();
    return null;
  }

  const { 0: client, 1: local } = new WebSocketPair();
  local.accept();
  remote.accept();

  const closeBoth = () => {
    clearTimeout(lifetime);
    for (const socket of [local, remote]) {
      try {
        socket.close();
      } catch {}
    }
  };
  const lifetime = setTimeout(closeBoth, LIFETIME_MS);
  const send = (socket: WebSocket, data: string | ArrayBuffer) => {
    try {
      socket.send(data);
    } catch {
      closeBoth();
    }
  };

  const state = subscriptions();
  remote.addEventListener("message", ({ data }) => {
    track(state, data);
    send(local, data);
  });
  local.addEventListener("message", ({ data }) => {
    if (!withinBudget(state)) return closeBoth();
    const verdict = screen(state, data);
    if ("reply" in verdict) send(local, verdict.reply);
    else send(remote, verdict.forward);
  });
  for (const socket of [local, remote]) {
    socket.addEventListener("close", closeBoth);
    socket.addEventListener("error", closeBoth);
  }

  return new Response(null, { status: 101, webSocket: client });
}
