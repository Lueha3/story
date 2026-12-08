import { isOwner, unauthorized } from "@/lib/auth";
import { checkLink, compare, pool, type MusinsaCheck } from "@/lib/musinsa";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Seoul: Musinsa answers Korean visitors, and it is close.
export const preferredRegion = "icn1";

const KEY = "musinsa";
type Saved = Record<string, MusinsaCheck>;

async function load(): Promise<Saved> {
  try {
    const raw = await (await getStore()).getSetting(KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

async function answer(saved: Saved) {
  const stories = await (await getStore()).listStories();
  const checks: Record<string, MusinsaCheck & ReturnType<typeof compare>> = {};
  for (const s of stories) {
    const c = saved[s.id];
    // a check made for a link the story no longer has says nothing about it
    if (!c || c.link !== s.link) continue;
    checks[s.id] = { ...c, ...compare(s.priceText, c) };
  }
  return { checks };
}

// The last Musinsa price check of every story. Owner only.
export async function GET(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  return Response.json(await answer(await load()));
}

// Checks Musinsa now. Body: { "ids": ["..."] } for some stories; without ids, every story on the site that has a link.
export async function POST(req: Request) {
  if (!isOwner(req)) return unauthorized(req);
  let body: { ids?: unknown; results?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const store = await getStore();
  const stories = await store.listStories();
  // Results read elsewhere (a logged-in Musinsa page, where member coupons show) are saved as they are.
  // Body: { "results": [{ "id": "...", "goodsNo": 1, "normalPrice": 1, "salePrice": 1, "finalPrice": 1, "coupons": [{ "name": "", "amount": 1 }], ... }] }
  if (Array.isArray(body.results)) {
    const saved = await load();
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
    let count = 0;
    for (const raw of body.results.slice(0, 300) as Record<string, unknown>[]) {
      const s = raw && typeof raw.id === "string" ? stories.find((x) => x.id === raw.id) : null;
      if (!s || !s.link) continue;
      const normalPrice = n(raw.normalPrice);
      const salePrice = n(raw.salePrice);
      const finalPrice = n(raw.finalPrice) ?? salePrice;
      const coupons = (Array.isArray(raw.coupons) ? raw.coupons : [])
        .slice(0, 10)
        .map((c: Record<string, unknown>) => ({ name: String(c?.name ?? "").slice(0, 80), amount: n(c?.amount) ?? 0 }));
      const rate = (p: number | null) => (normalPrice && p != null ? Math.round((1 - p / normalPrice) * 100) : null);
      saved[s.id] = {
        link: s.link,
        goodsNo: n(raw.goodsNo),
        name: String(raw.name ?? "").slice(0, 200),
        normalPrice,
        salePrice,
        saleRate: rate(salePrice),
        couponAmount: salePrice != null && finalPrice != null ? Math.max(0, salePrice - finalPrice) : 0,
        finalPrice,
        finalRate: rate(finalPrice),
        soldOut: Boolean(raw.soldOut),
        timeSale: Boolean(raw.timeSale),
        checkedAt: new Date().toISOString(),
        error: typeof raw.error === "string" && raw.error ? raw.error.slice(0, 200) : null,
        source: "member",
        coupons,
      };
      count += 1;
    }
    await store.setSetting(KEY, JSON.stringify(saved));
    return Response.json({ ...(await answer(saved)), saved: count });
  }
  const ids = Array.isArray(body.ids) ? new Set(body.ids.filter((v): v is string => typeof v === "string")) : null;
  const todo = stories.filter((s) => s.link && (ids ? ids.has(s.id) : !s.hidden));
  // One product at a time, at a person's pace: the admin page asks for them one by one with a pause between.
  if (todo.length > 3) return Response.json({ error: "한 번에 3개까지 확인할 수 있어요." }, { status: 400 });
  const saved = await load();
  // the same link checked once, even when several stories share it
  const byLink = new Map<string, Promise<MusinsaCheck>>();
  const results = await pool(todo, 1, (s) => {
    const link = s.link as string;
    let job = byLink.get(link);
    if (!job) {
      const prev = saved[s.id];
      job = checkLink(link, prev && prev.link === link ? prev.goodsNo : null);
      byLink.set(link, job);
    }
    return job;
  });
  todo.forEach((s, i) => {
    const prev = saved[s.id];
    // turned away: keep what the last good check said
    if (results[i].blocked && prev && prev.link === s.link && !prev.error) return;
    saved[s.id] = results[i];
  });
  // drop checks of stories that are gone
  const alive = new Set(stories.map((s) => s.id));
  Object.keys(saved).forEach((k) => {
    if (!alive.has(k)) delete saved[k];
  });
  await store.setSetting(KEY, JSON.stringify(saved));
  const out = await answer(saved);
  const failed = results.filter((r) => r.error).length;
  return Response.json({ ...out, checked: todo.length, failed, blocked: results.some((r) => r.blocked) });
}
