// Reads the current price of a story's product on Musinsa and compares it with the price written on the story.
// Musinsa has no public API for this; the product page itself reads its price from goods-detail.musinsa.com,
// which answers without a login. Coupons that depend on the member (first order, grade coupons) need a login,
// so only the coupon every visitor gets is counted.

export interface MusinsaCheck {
  link: string;
  goodsNo: number | null;
  name: string;
  /** 정가 */
  normalPrice: number | null;
  /** 할인가 (before coupons) and its rate */
  salePrice: number | null;
  saleRate: number | null;
  /** the coupon everyone gets on this product, in won (0 = none) */
  couponAmount: number;
  /** what a visitor pays with that coupon, and the total rate from 정가 */
  finalPrice: number | null;
  finalRate: number | null;
  soldOut: boolean;
  timeSale: boolean;
  checkedAt: string;
  error: string | null;
  /** true when Musinsa turned the request away (403/429): the run stops there instead of asking again */
  blocked?: boolean;
  /** "member": read from a logged-in Musinsa page, so member-only coupons are counted */
  source?: "member";
  /** the coupons that price uses, as the page names them */
  coupons?: { name: string; amount: number }[];
}

export type Verdict = "same" | "up" | "down" | "soldout" | "unknown" | "error";

export interface StoryPrice {
  price: number | null;
  rate: number | null;
  coupon: number | null;
}

/** "30% 69,790원", "65,340원 할인 128,690원", "43,020원 할인" */
export function parseStoryPrice(text: string): StoryPrice {
  const t = text || "";
  const rateM = t.match(/(\d{1,2})\s*%/);
  const couponM = t.match(/(\d[\d,]*)\s*원\s*할인/);
  const rest = t.replace(/\d[\d,]*\s*원\s*할인/g, " ");
  const nums = (rest.match(/\d[\d,]*(?=\s*원)/g) || []).map((x) => Number(x.replace(/,/g, ""))).filter((n) => n >= 1000);
  return {
    price: nums.length ? Math.min(...nums) : null,
    rate: rateM ? Number(rateM[1]) : null,
    coupon: couponM ? Number(couponM[1].replace(/,/g, "")) : null,
  };
}

/** How the price now compares with the story. diff > 0: dearer now than on the story. */
export function compare(priceText: string, c: MusinsaCheck | null | undefined): { verdict: Verdict; diff: number | null } {
  if (!c) return { verdict: "unknown", diff: null };
  if (c.error || c.finalPrice == null) return { verdict: "error", diff: null };
  if (c.soldOut) return { verdict: "soldout", diff: null };
  const s = parseStoryPrice(priceText);
  if (s.price != null) {
    const diff = c.finalPrice - s.price;
    // a few won either way is rounding on the story, not a change
    if (Math.abs(diff) <= 100) return { verdict: "same", diff: 0 };
    return { verdict: diff > 0 ? "up" : "down", diff };
  }
  if (s.coupon != null) {
    // the story only says how much the coupon takes off: less off now = dearer
    const diff = s.coupon - c.couponAmount;
    if (Math.abs(diff) <= 100) return { verdict: "same", diff: 0 };
    return { verdict: diff > 0 ? "up" : "down", diff };
  }
  return { verdict: "unknown", diff: null };
}

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const HEADERS = { "user-agent": UA, "accept-language": "ko-KR,ko;q=0.9", accept: "*/*" };

function goodsNoIn(url: string): number | null {
  const m = url.match(/musinsa\.com\/(?:products|app\/goods|goods)\/(\d{3,})/i) || url.match(/[?&]goodsNo=(\d{3,})/i);
  return m ? Number(m[1]) : null;
}

async function timed(url: string, init: RequestInit, ms = 8000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, cache: "no-store" });
  } finally {
    clearTimeout(t);
  }
}

/** The product number behind a curator link (www.musinsa.com/curator/goods/XXXX), found by following its redirects. */
export async function resolveGoodsNo(link: string): Promise<number | null> {
  const direct = goodsNoIn(link);
  if (direct) return direct;
  let url = link;
  for (let i = 0; i < 6; i += 1) {
    const r = await timed(url, { redirect: "manual", headers: HEADERS });
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) {
      const next = new URL(loc, url).toString();
      const n = goodsNoIn(next) || goodsNoIn(decodeURIComponent(next));
      if (n) return n;
      url = next;
      continue;
    }
    const body = await r.text();
    const n = goodsNoIn(r.url) || goodsNoIn(body);
    return n;
  }
  return null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function checkLink(link: string, knownGoodsNo?: number | null): Promise<MusinsaCheck> {
  const base: MusinsaCheck = {
    link,
    goodsNo: knownGoodsNo ?? null,
    name: "",
    normalPrice: null,
    salePrice: null,
    saleRate: null,
    couponAmount: 0,
    finalPrice: null,
    finalRate: null,
    soldOut: false,
    timeSale: false,
    checkedAt: new Date().toISOString(),
    error: null,
  };
  try {
    const goodsNo = knownGoodsNo || (await resolveGoodsNo(link));
    if (!goodsNo) return { ...base, error: "링크에서 무신사 상품을 찾지 못했어요." };
    base.goodsNo = goodsNo;
    const r = await timed(`https://goods-detail.musinsa.com/api2/goods/${goodsNo}`, { headers: { ...HEADERS, accept: "application/json" } });
    if (r.status === 404) return { ...base, error: "무신사에서 내려간 상품이에요." };
    if (r.status === 403 || r.status === 429) return { ...base, blocked: true, error: "무신사가 잠시 접속을 막았어요. 시간을 두고 다시 확인해 주세요." };
    if (!r.ok) return { ...base, error: `무신사가 응답하지 않았어요 (${r.status}).` };
    const j = (await r.json()) as { data?: Record<string, unknown> };
    const d = j.data;
    if (!d) return { ...base, error: "무신사 응답에 상품 정보가 없어요." };
    const p = (d.goodsPrice || {}) as Record<string, unknown>;
    const salePrice = num(p.salePrice);
    const finalPrice = num(p.finalPrice) ?? num(p.couponPrice) ?? salePrice;
    const coupon = num(d.couponDcPrice) ?? (salePrice != null && finalPrice != null ? salePrice - finalPrice : 0);
    return {
      ...base,
      name: String(d.goodsNm || ""),
      normalPrice: num(p.normalPrice),
      salePrice,
      saleRate: num(p.discountRate),
      couponAmount: Math.max(0, coupon || 0),
      finalPrice,
      finalRate: num(p.finalDiscount) ?? num(p.totalDiscount),
      soldOut: Boolean(d.isOutOfStock) || ["SOLDOUT", "SOLD_OUT", "STOP", "STOP_SALE"].includes(String(d.goodsSaleType)),
      timeSale: Boolean(d.isTimeSale),
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return { ...base, error: aborted ? "무신사가 너무 늦게 답해서 건너뛰었어요." : "무신사에 연결하지 못했어요." };
  }
}

/** Runs jobs a few at a time. */
export async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}
