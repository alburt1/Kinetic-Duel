// Sends a push notification to the other player. Called by the app after a post, a record, a comment or a reaction.
import webpush from "web-push";

const FIREBASE_KEY = "AIzaSyASxuf6NA4Fk2REzZk6L00QzCkvNaVgvoM";
const PROJECT = "kinetic-duel";
const SIDES = { "siebe.kineticduel@example.com": "a", "alburt.kineticduel@example.com": "b" };
const PUBLIC_KEY = "BHSsn1mU7l2VAZ9OWic_9KmgaIhpdzj0UaNnw6Lmmx0bdi_Hj7YGVYX7bW1D13eGAAiDMFjhf2B5P16wUGV68eY";

export const config = { path: "/api/notify" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default async req => {
  if (req.method !== "POST") return reply(405, { error: "POST only" });
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!priv) return reply(500, { error: "VAPID_PRIVATE_KEY is not set" });
  const token = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  const who = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken: token })
  }).then(r => r.ok ? r.json() : null).catch(() => null);
  const from = SIDES[who?.users?.[0]?.email];
  if (!from) return reply(401, { error: "Not signed in" });
  let body;
  try { body = await req.json(); } catch { return reply(400, { error: "Bad request" }); }
  const to = from === "a" ? "b" : "a";
  const title = String(body.title || "Kinetic Duel").slice(0, 80), text = String(body.body || "").slice(0, 200);

  // Read the other player's subscription as the signed-in caller, so the database rules still apply.
  const doc = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/push/${to}`, {
    headers: { authorization: "Bearer " + token }
  });
  if (doc.status === 404) return reply(200, { sent: false, reason: "not subscribed" });
  if (!doc.ok) return reply(502, { error: "Couldn't read subscription", status: doc.status });
  const subs = Object.values((await doc.json()).fields || {}).map(f => { try { return JSON.parse(f.stringValue); } catch { return null; } }).filter(s => s?.endpoint);
  if (!subs.length) return reply(200, { sent: false, reason: "not subscribed" });

  webpush.setVapidDetails("https://kinetic-duel.netlify.app", PUBLIC_KEY, priv);
  const results = await Promise.allSettled(subs.map(s => webpush.sendNotification(s, JSON.stringify({ title, body: text, tag: body.tag || "kd" }), { TTL: 3600 })));
  const ok = results.filter(r => r.status === "fulfilled").length;
  results.filter(r => r.status === "rejected").forEach(r => console.log("push failed", r.reason?.statusCode, r.reason?.body));
  return reply(200, { sent: ok > 0, delivered: ok, of: subs.length });
};
