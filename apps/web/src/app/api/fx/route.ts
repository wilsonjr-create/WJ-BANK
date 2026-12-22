import { FX_CODES, normalizeFxRows, type FxSnapshot } from "../../../lib/fx-model";

export const runtime = "nodejs";

export async function GET() {
  const url = new URL("https://api.frankfurter.dev/v2/rates");
  url.searchParams.set("base", "EUR");
  url.searchParams.set("quotes", FX_CODES.join(","));
  url.searchParams.set("providers", "ecb");
  try {
    const upstream = await fetch(url, {
      headers: { Accept: "application/json" },
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(6_000)
    });
    if (!upstream.ok) throw new Error("Reference rate provider unavailable");
    const quotes = normalizeFxRows(await upstream.json());
    if (!quotes.length) throw new Error("Provider returned no valid EUR quotes");
    const snapshot: FxSnapshot = {
      base: "EUR", source: "BCE", quotes, retrievedAt: new Date().toISOString()
    };
    return Response.json(snapshot, {
      headers: { "Cache-Control": "public, max-age=60, s-maxage=900, stale-while-revalidate=300" }
    });
  } catch {
    return Response.json({ error: "Cotações de referência indisponíveis." }, {
      status: 503, headers: { "Cache-Control": "no-store" }
    });
  }
}
