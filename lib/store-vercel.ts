import { neon } from "@neondatabase/serverless";
import { del, get, list, put } from "@vercel/blob";
import { blobConfigured, blobStoreId, blobToken } from "./env";
import { dayBefore, type Stats } from "./stats";
import type { Store } from "./store";
import type { Category, QueuedLink, Story, StoryStatus } from "./types";

// Production: Postgres for records (DATABASE_URL), Vercel Blob for images (BLOB_READ_WRITE_TOKEN).

type Row = Record<string, unknown>;

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

function rowToStory(r: Row): Story {
  return {
    id: String(r.id),
    imageUrl: String(r.image_url),
    imageHash: String(r.image_hash),
    takenAt: iso(r.taken_at),
    createdAt: iso(r.created_at),
    category: r.category as Category,
    itemName: String(r.item_name ?? ""),
    priceText: String(r.price_text ?? ""),
    sure: Boolean(r.sure),
    altCategory: (r.alt_category as Category | null) ?? null,
    reason: String(r.reason ?? ""),
    link: (r.link as string | null) ?? null,
    hidden: Boolean(r.hidden),
    checked: Boolean(r.checked),
    status: r.status as StoryStatus,
    linkBox: parseBox(r.link_box),
    stickerChecked: Boolean(r.sticker_checked),
    timeSale: Boolean(r.time_sale),
    saleState: r.sale_state === "soldout" || r.sale_state === "expired" ? r.sale_state : null,
    pinnedAt: r.pinned_at ? iso(r.pinned_at) : null,
    hideAt: r.hide_at ? iso(r.hide_at) : null,
    markedAt: r.marked_at ? iso(r.marked_at) : null,
  };
}

function parseBox(v: unknown) {
  if (typeof v !== "string" || !v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

function rowToLink(r: Row): QueuedLink {
  return {
    id: String(r.id),
    url: String(r.url),
    createdAt: iso(r.created_at),
    storyId: (r.story_id as string | null) ?? null,
  };
}

const STORY_COLS: Record<keyof Story, string> = {
  id: "id",
  imageUrl: "image_url",
  imageHash: "image_hash",
  takenAt: "taken_at",
  createdAt: "created_at",
  category: "category",
  itemName: "item_name",
  priceText: "price_text",
  sure: "sure",
  altCategory: "alt_category",
  reason: "reason",
  link: "link",
  hidden: "hidden",
  checked: "checked",
  status: "status",
  linkBox: "link_box",
  stickerChecked: "sticker_checked",
  timeSale: "time_sale",
  saleState: "sale_state",
  pinnedAt: "pinned_at",
  hideAt: "hide_at",
  markedAt: "marked_at",
};

const LINK_COLS: Record<keyof QueuedLink, string> = {
  id: "id",
  url: "url",
  createdAt: "created_at",
  storyId: "story_id",
};

const NO_BLOB =
  "이미지 저장소가 연결되지 않았어요. Vercel › Storage에서 Blob을 이 프로젝트에 연결하고 다시 배포해 주세요.";

/** A token if the store has one; otherwise the store id, and the SDK signs with Vercel's own OIDC token. */
function blobAuth(): { token?: string; storeId?: string } {
  const token = blobToken();
  const storeId = blobStoreId();
  return storeId ? { storeId, ...(token ? { token } : {}) } : { token };
}

/** Reads a picture saved in a private store, for /api/image. */
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function readOnce(path: string) {
  const r = await get(path, { access: "private", ...blobAuth() });
  return r && r.statusCode === 200 ? r : null;
}

/**
 * Reads a story picture. A busy moment (many pictures asked for at once) is tried again before giving up.
 * `exact` is false when the picture under that name is gone and the story's other saved picture is served.
 */
export async function readPrivateImage(name: string) {
  let lastErr: unknown = null;
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await readOnce("stories/" + name);
      if (r) return { ...r, exact: true };
      break; // answered, and it is not there
    } catch (err) {
      lastErr = err;
      await wait(250 * (i + 1));
    }
  }
  if (lastErr) throw lastErr;
  // Every picture of one story starts with the story's id: serve the one that is still there.
  const id = name.split("-")[0];
  const found = await list({ prefix: "stories/" + id + "-", limit: 5, ...blobAuth() });
  for (const b of found.blobs) {
    const r = await readOnce(b.pathname);
    if (r) return { ...r, exact: false };
  }
  return null;
}

export function createVercelStore(databaseUrl: string): Store {
  const sql = neon(databaseUrl);
  let ready: Promise<unknown> | null = null;

  function init() {
    if (!ready) {
      ready = (async () => {
        await sql`CREATE TABLE IF NOT EXISTS stories (
          id text PRIMARY KEY,
          image_url text NOT NULL,
          image_hash text NOT NULL UNIQUE,
          taken_at timestamptz NOT NULL,
          created_at timestamptz NOT NULL,
          category text NOT NULL,
          item_name text NOT NULL DEFAULT '',
          price_text text NOT NULL DEFAULT '',
          sure boolean NOT NULL DEFAULT true,
          alt_category text,
          reason text NOT NULL DEFAULT '',
          link text,
          hidden boolean NOT NULL DEFAULT false,
          checked boolean NOT NULL DEFAULT false,
          status text NOT NULL
        )`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS link_box text`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS sticker_checked boolean NOT NULL DEFAULT false`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS time_sale boolean NOT NULL DEFAULT false`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS sale_state text`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS pinned_at timestamptz`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS hide_at timestamptz`;
        await sql`ALTER TABLE stories ADD COLUMN IF NOT EXISTS marked_at timestamptz`;
        await sql`CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL)`;
        await sql`CREATE TABLE IF NOT EXISTS events (
          id bigserial PRIMARY KEY,
          ts timestamptz NOT NULL,
          day text NOT NULL,
          type text NOT NULL,
          story_id text,
          visitor text NOT NULL,
          source text NOT NULL,
          device text NOT NULL
        )`;
        await sql`CREATE INDEX IF NOT EXISTS events_day ON events (day)`;
        await sql`CREATE INDEX IF NOT EXISTS events_ts ON events (ts)`;
        await sql`CREATE TABLE IF NOT EXISTS links (
          id text PRIMARY KEY,
          url text NOT NULL,
          created_at timestamptz NOT NULL,
          story_id text
        )`;
      })().catch((e) => {
        ready = null;
        throw e;
      });
    }
    return ready;
  }

  // Builds "UPDATE t SET a = $1, b = $2 WHERE id = $n" from a patch, using a fixed column map only.
  async function patchRow(table: string, cols: Record<string, string>, id: string, patch: Record<string, unknown>) {
    const sets: string[] = [];
    const vals: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (k === "id" || !(k in cols) || v === undefined) continue;
      vals.push(k === "linkBox" && v !== null ? JSON.stringify(v) : v);
      sets.push(`${cols[k]} = $${vals.length}`);
    }
    if (!sets.length) return [] as Row[];
    vals.push(id);
    return (await sql.query(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${vals.length} RETURNING *`, vals)) as Row[];
  }

  return {
    async listStories() {
      await init();
      return ((await sql`SELECT * FROM stories ORDER BY taken_at DESC`) as Row[]).map(rowToStory);
    },
    async getStory(id) {
      await init();
      const rows = (await sql`SELECT * FROM stories WHERE id = ${id}`) as Row[];
      return rows[0] ? rowToStory(rows[0]) : null;
    },
    async findByHash(hash) {
      await init();
      const rows = (await sql`SELECT * FROM stories WHERE image_hash = ${hash}`) as Row[];
      return rows[0] ? rowToStory(rows[0]) : null;
    },
    async insertStory(s) {
      await init();
      await sql`INSERT INTO stories (id, image_url, image_hash, taken_at, created_at, category, item_name, price_text,
        sure, alt_category, reason, link, hidden, checked, status, link_box, sticker_checked)
        VALUES (${s.id}, ${s.imageUrl}, ${s.imageHash}, ${s.takenAt}, ${s.createdAt}, ${s.category}, ${s.itemName},
        ${s.priceText}, ${s.sure}, ${s.altCategory}, ${s.reason}, ${s.link}, ${s.hidden}, ${s.checked}, ${s.status},
        ${s.linkBox ? JSON.stringify(s.linkBox) : null}, ${s.stickerChecked})`;
    },
    async updateStory(id, patch) {
      await init();
      const rows = await patchRow("stories", STORY_COLS, id, patch as Record<string, unknown>);
      if (rows[0]) return rowToStory(rows[0]);
      return this.getStory(id);
    },
    async deleteStory(id) {
      await init();
      await sql`DELETE FROM stories WHERE id = ${id}`;
      await sql`UPDATE links SET story_id = NULL WHERE story_id = ${id}`;
    },
    async addEvent(e) {
      await init();
      await sql`INSERT INTO events (ts, day, type, story_id, visitor, source, device)
        VALUES (${e.ts}, ${e.day}, ${e.type}, ${e.storyId}, ${e.visitor}, ${e.source}, ${e.device})`;
    },
    async pruneEvents(beforeDay) {
      await init();
      await sql`DELETE FROM events WHERE day < ${beforeDay}`;
    },
    async stats(today) {
      await init();
      const yesterday = dayBefore(today, 1);
      const d7 = dayBefore(today, 6);
      const d30 = dayBefore(today, 29);
      const n = (v: unknown) => Number(v ?? 0);
      const [nowRows, dayRows, sumRows, srcRows, devRows, topRows, dailyRows, hourRows, storyRows] = await Promise.all([
        sql`SELECT count(DISTINCT visitor) AS n FROM events WHERE ts > now() - interval '5 minutes'`,
        sql`SELECT day, count(DISTINCT visitor) AS visitors,
              count(*) FILTER (WHERE type = 'visit') AS visits,
              count(*) FILTER (WHERE type = 'view') AS views,
              count(*) FILTER (WHERE type = 'click') AS clicks
            FROM events WHERE day IN (${today}, ${yesterday}) GROUP BY day`,
        sql`SELECT coalesce(sum(v) FILTER (WHERE day >= ${d7}), 0) AS week, coalesce(sum(v), 0) AS month
            FROM (SELECT day, count(DISTINCT visitor) AS v FROM events WHERE day >= ${d30} GROUP BY day) t`,
        sql`SELECT source AS key, count(DISTINCT day || visitor) AS visitors FROM events WHERE day >= ${d30} GROUP BY source ORDER BY 2 DESC`,
        sql`SELECT device AS key, count(DISTINCT day || visitor) AS visitors FROM events WHERE day >= ${d30} GROUP BY device ORDER BY 2 DESC`,
        sql`SELECT story_id, count(*) FILTER (WHERE type = 'view') AS views, count(*) FILTER (WHERE type = 'click') AS clicks
            FROM events WHERE story_id IS NOT NULL AND day >= ${d30} GROUP BY story_id
            ORDER BY clicks DESC, views DESC LIMIT 10`,
        sql`SELECT day, count(DISTINCT visitor) AS visitors FROM events WHERE day >= ${d30} GROUP BY day`,
        sql`SELECT extract(hour FROM ts AT TIME ZONE 'Asia/Seoul')::int AS h, count(DISTINCT day || visitor) AS visitors
            FROM events WHERE day >= ${d30} GROUP BY 1`,
        sql`SELECT story_id, count(*) FILTER (WHERE type = 'view') AS views, count(*) FILTER (WHERE type = 'click') AS clicks
            FROM events WHERE story_id IS NOT NULL AND day >= ${d30} GROUP BY story_id`,
      ]);
      const hours = Array.from({ length: 24 }, () => 0);
      (hourRows as Row[]).forEach((r) => {
        const h = n(r.h);
        if (h >= 0 && h < 24) hours[h] = n(r.visitors);
      });
      const pick = (day: string) => {
        const r = (dayRows as Row[]).find((x) => x.day === day);
        return { visitors: n(r?.visitors), visits: n(r?.visits), views: n(r?.views), clicks: n(r?.clicks) };
      };
      const daily = new Map((dailyRows as Row[]).map((r) => [String(r.day), n(r.visitors)]));
      const out: Stats = {
        now: n((nowRows as Row[])[0]?.n),
        today: pick(today),
        yesterday: pick(yesterday),
        week: n((sumRows as Row[])[0]?.week),
        month: n((sumRows as Row[])[0]?.month),
        sources: (srcRows as Row[]).map((r) => ({ key: String(r.key), visitors: n(r.visitors) })),
        devices: (devRows as Row[]).map((r) => ({ key: String(r.key), visitors: n(r.visitors) })),
        top: (topRows as Row[]).map((r) => ({ storyId: String(r.story_id), views: n(r.views), clicks: n(r.clicks) })),
        days: Array.from({ length: 30 }, (_, i) => dayBefore(today, 29 - i)).map((d) => ({ day: d, visitors: daily.get(d) ?? 0 })),
        hours,
        perStory: (storyRows as Row[]).map((r) => ({ storyId: String(r.story_id), views: n(r.views), clicks: n(r.clicks) })),
      };
      return out;
    },
    async getSetting(key) {
      await init();
      const rows = (await sql`SELECT value FROM settings WHERE key = ${key}`) as Row[];
      return rows[0] ? String(rows[0].value) : null;
    },
    async setSetting(key, value) {
      await init();
      await sql`INSERT INTO settings (key, value) VALUES (${key}, ${value})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    },
    async listLinks() {
      await init();
      return ((await sql`SELECT * FROM links ORDER BY created_at DESC LIMIT 500`) as Row[]).map(rowToLink);
    },
    async insertLink(l) {
      await init();
      await sql`INSERT INTO links (id, url, created_at, story_id) VALUES (${l.id}, ${l.url}, ${l.createdAt}, ${l.storyId})`;
    },
    async updateLink(id, patch) {
      await init();
      await patchRow("links", LINK_COLS, id, patch as Record<string, unknown>);
    },
    async getImage(url) {
      if (url.startsWith("/api/image/")) {
        const r = await readPrivateImage(url.slice("/api/image/".length));
        if (!r) throw new Error("image not found");
        return Buffer.from(await new Response(r.stream).arrayBuffer());
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error("image fetch failed " + res.status);
      return Buffer.from(await res.arrayBuffer());
    },
    async putImage(name, data, contentType) {
      if (!blobConfigured()) throw new Error(NO_BLOB);
      const opts = { contentType, addRandomSuffix: false, ...blobAuth() };
      // A private store (the default for new stores) is served through /api/image; a public one directly.
      try {
        await put("stories/" + name, data, { ...opts, access: "private" });
        return "/api/image/" + name;
      } catch (privateErr) {
        try {
          const blob = await put("stories/" + name, data, { ...opts, access: "public" });
          return blob.url;
        } catch {
          throw privateErr;
        }
      }
    },
    async deleteImage(url) {
      if (!blobConfigured()) return;
      if (!url.startsWith("/api/image/")) {
        await del(url, blobAuth());
        return;
      }
      // a story can have two saved pictures (as uploaded, and with the sticker painted out): remove both
      const name = url.slice("/api/image/".length);
      const found = await list({ prefix: "stories/" + name.split("-")[0] + "-", limit: 10, ...blobAuth() });
      const all = Array.from(new Set(["stories/" + name, ...found.blobs.map((b) => b.pathname)]));
      await del(all, blobAuth());
    },
  };
}
