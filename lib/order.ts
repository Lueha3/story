import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

export interface OrderOut {
  /** photo indexes in the order they appear in the phone's photo library, first to last */
  order: number[];
  /** photos placed without being certain (look-alikes, a cut-off cell) */
  unsure: number[];
  /** photos that could not be found in the captures */
  missing: number[];
  /** library cells in the captures that match none of the photos */
  extra: number;
}

const Result = z.object({
  cells: z.array(
    z.object({
      photo: z.number().int().nullable(),
      sure: z.boolean(),
    }),
  ),
});

const SYSTEM = `You put photos in the order they have in an iPhone photo library.

You get two things:
1. "Captures": screenshots of the iPhone Photos app showing the library as a grid (usually 3 columns).
   The grid reads left to right, then top to bottom: the top-left cell is the earliest, the bottom-right the latest.
   Several captures are taken while scrolling, so one capture continues where another ends and they overlap:
   the last rows of one capture are the first rows of the next. The captures may be given in any order; use the
   overlapping rows to chain them, the capture that shows earlier rows first. Count each library cell once.
   Parts of the screen cover the grid (the title and date at the top, buttons at the bottom) and the first or
   last row may be cut off; a cell that is partly hidden still counts if its picture can be recognised.
2. "Photos": the full pictures, each labelled "Photo N". They are Instagram story images of fashion products
   (a product picture, a Korean caption, a price). In the grid each one appears as a small crop of its middle.

Task: list every library cell, in library order (the chained captures, left to right, top to bottom), and for
each cell say which Photo it is.
- photo: the number of the matching Photo, or null when the cell matches none of the Photos.
- Many photos look alike (the same shoe twice, three long black coats). Tell them apart by the caption text,
  the price, the colour, the pose, the crop. Each Photo is used for at most one cell.
- sure: true only when the match is unmistakable. false when it could be one of several look-alikes, or the
  cell is too cut off or hidden to be certain.
- Do not skip cells and do not reorder them: the order of your list is the whole point.`;

const jpeg = (data: string): Anthropic.Beta.BetaContentBlockParam => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });

export async function orderByLibrary(captures: string[], photos: string[]): Promise<OrderOut> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("AI 키가 설정되지 않아 대조할 수 없어요.");
  const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: `Captures (${captures.length}):` }];
  captures.forEach((c, i) => {
    content.push({ type: "text", text: `Capture ${i + 1}:` });
    content.push(jpeg(c));
  });
  content.push({ type: "text", text: `Photos (${photos.length}), numbered from 0:` });
  photos.forEach((p, i) => {
    content.push({ type: "text", text: `Photo ${i}:` });
    content.push(jpeg(p));
  });

  const client = new Anthropic();
  const model = process.env.CLASSIFY_MODEL || "claude-opus-5-5";
  const fallback = model.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
  const response = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    ...fallback,
    output_config: { effort: (process.env.ORDER_EFFORT as "low" | "medium" | "high" | undefined) ?? "medium", format: betaZodOutputFormat(Result) },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) throw new Error("AI가 사진첩을 읽지 못했어요. 캡처를 다시 찍어서 시도해 주세요.");

  // Keep the answer honest: indexes in range, each photo once (a photo named twice is unsure both times).
  const order: number[] = [];
  const unsure = new Set<number>();
  let extra = 0;
  for (const c of response.parsed_output.cells) {
    if (c.photo === null || c.photo < 0 || c.photo >= photos.length) {
      extra += 1;
      continue;
    }
    if (order.includes(c.photo)) {
      unsure.add(c.photo);
      continue;
    }
    order.push(c.photo);
    if (!c.sure) unsure.add(c.photo);
  }
  const missing = photos.map((_, i) => i).filter((i) => !order.includes(i));
  return { order, unsure: Array.from(unsure), missing, extra };
}
