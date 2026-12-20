// Supabase Edge Function: send-push
// The database calls this with a list of subscriptions and the text to show.
// It never sees letter contents, only the short generic text built by the database.
import webpush from "npm:web-push@3.6.7";

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com",
  Deno.env.get("VAPID_PUBLIC")!,
  Deno.env.get("VAPID_PRIVATE")!,
);

Deno.serve(async (req) => {
  if (req.headers.get("x-push-secret") !== Deno.env.get("PUSH_SECRET")) {
    return new Response("Forbidden", { status: 403 });
  }
  let input: any;
  try { input = await req.json(); } catch { return new Response("Bad request", { status: 400 }); }

  const subs: any[] = Array.isArray(input.subs) ? input.subs : [];
  const payload = JSON.stringify({
    title: String(input.title ?? "Sweet Notes").slice(0, 120),
    body: String(input.body ?? "").slice(0, 200),
    tag: input.tag ? String(input.tag) : undefined,
    url: "/",
  });

  const results = await Promise.allSettled(
    subs.map((s) =>
      webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 86400 },
      )
    ),
  );
  const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  failed.forEach((f) => console.error("push failed:", f.reason?.statusCode, f.reason?.body ?? f.reason?.message));

  return new Response(
    JSON.stringify({ sent: results.length - failed.length, failed: failed.length }),
    { headers: { "Content-Type": "application/json" } },
  );
});
