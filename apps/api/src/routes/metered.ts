import net from "node:net";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { FluxStore } from "../db.js";
import { createFlux402Middleware } from "../middleware/flux402.js";

function isPrivateIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (clean === "::1" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  if (!net.isIPv4(clean)) return false;
  const parts = clean.split(".").map(Number);
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

export function assertSafeUpstreamUrl(rawUrl: string, allowPrivate = false): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Upstream URL must use http or https");
  }
  if (!allowPrivate) {
    const host = url.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      isPrivateIp(host)
    ) {
      throw new Error(`Blocked private/local upstream host: ${host}`);
    }
  }
  return url;
}

const SummarizeBody = z.object({
  text: z.string().min(1).max(10_000),
});

const SentimentBody = z.object({
  text: z.string().min(1).max(4_000),
});

export function registerMeteredRoutes(
  app: FastifyInstance,
  store: FluxStore,
  config: AppConfig,
): void {
  const guard = createFlux402Middleware(store, config);

  app.post(
    "/v1/metered/summarize",
    { preHandler: guard },
    async (request, reply) => {
      const parsed = SummarizeBody.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Provide { text: string }" });
      }
      const words = parsed.data.text.trim().split(/\s+/);
      const summary =
        words.length <= 18
          ? parsed.data.text.trim()
          : `${words.slice(0, 18).join(" ")}...`;

      return {
        service: "stellar-ai-summarizer",
        wordCount: words.length,
        summary,
        settledOn: "flux402-cumulative-voucher",
      };
    },
  );

  app.get(
    "/v1/metered/oracle",
    { preHandler: guard },
    async (request) => {
      const query = request.query as { pair?: string };
      const pair = (query.pair ?? "XLM/USDC").toUpperCase();
      const baseQuotes: Record<string, number> = {
        "XLM/USDC": 0.3421,
        "EURC/USDC": 1.0785,
        "BTC/USDC": 96420.5,
      };
      const mid = baseQuotes[pair] ?? 1.0;
      const jitter = Number((((Date.now() % 100) - 50) * 0.00001).toFixed(5));
      return {
        service: "live-fx-liquidity-oracle",
        pair,
        price: Number((mid + jitter).toFixed(5)),
        bid: Number((mid + jitter - 0.0002).toFixed(5)),
        ask: Number((mid + jitter + 0.0002).toFixed(5)),
        timestamp: new Date().toISOString(),
      };
    },
  );

  app.post(
    "/v1/metered/sentiment",
    { preHandler: guard },
    async (request, reply) => {
      const parsed = SentimentBody.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Provide { text: string }" });
      }
      const lower = parsed.data.text.toLowerCase();
      const bullishWords = ["surge", "growth", "bull", "fast", "adopt", "launch", "profit", "gain"];
      const bearishWords = ["drop", "risk", "hack", "loss", "delay", "fail", "crash", "slow"];
      let score = 0;
      for (const w of bullishWords) if (lower.includes(w)) score += 0.25;
      for (const w of bearishWords) if (lower.includes(w)) score -= 0.25;
      score = Math.max(-1, Math.min(1, score));

      return {
        service: "market-sentiment-classifier",
        label: score > 0.1 ? "bullish" : score < -0.1 ? "bearish" : "neutral",
        score: Number(score.toFixed(2)),
        confidence: 0.91,
      };
    },
  );

  app.all(
    "/v1/proxy/:providerId",
    { preHandler: guard },
    async (request, reply) => {
      const { providerId } = request.params as { providerId: string };
      const provider = store.getProviderById(Number(providerId));
      if (!provider) {
        return reply.code(404).send({ error: "Provider not found" });
      }
      if (!provider.upstream_url) {
        return {
          proxied: false,
          mode: "sandbox-echo",
          providerId: provider.id,
          providerName: provider.name,
          method: request.method,
          body: request.body ?? null,
        };
      }

      try {
        const targetUrl = assertSafeUpstreamUrl(
          provider.upstream_url,
          config.allowPrivateUpstreams,
        );
        const queryIdx = request.url.indexOf("?");
        if (queryIdx !== -1) {
          const incomingParams = new URLSearchParams(request.url.slice(queryIdx + 1));
          for (const [k, v] of incomingParams.entries()) {
            targetUrl.searchParams.append(k, v);
          }
        }

        const upstreamRes = await fetch(targetUrl.toString(), {
          method: request.method,
          headers: {
            "content-type":
              typeof request.headers["content-type"] === "string"
                ? request.headers["content-type"]
                : "application/json",
          },
          body:
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : JSON.stringify(request.body ?? {}),
          signal: AbortSignal.timeout(15_000),
        });
        const text = await upstreamRes.text();
        const contentType = upstreamRes.headers.get("content-type");
        if (contentType) {
          reply.header("content-type", contentType);
        }
        return reply.code(upstreamRes.status).send(text);
      } catch (err) {
        return reply.code(502).send({
          error: "upstream_proxy_error",
          message: err instanceof Error ? err.message : "Failed to reach upstream provider",
        });
      }
    },
  );
}
