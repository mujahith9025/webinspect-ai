import { initBotId } from "botid/client/core";

// BotID client script (/149e9513-.../c.js) is routed automatically by Vercel Edge.
// Guard against localhost/127.0.0.1 under local `next start` where Vercel Edge proxy is absent.
if (
  typeof window !== "undefined" &&
  window.location.hostname !== "127.0.0.1" &&
  window.location.hostname !== "localhost"
) {
  initBotId({
    protect: [
      { path: "/api/audits/guest", method: "POST" },
      { path: "/api/ai/explain", method: "POST" },
      { path: "/api/ai/ask", method: "POST" },
    ],
  });
}
