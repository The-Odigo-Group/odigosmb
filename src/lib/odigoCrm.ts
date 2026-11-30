import { createHash, createHmac, randomBytes } from "node:crypto";

export function signRequest(opts: {
  secret: string;
  method: "GET" | "POST";
  path: string;
  raw: string;
  timestamp: string;
  nonce: string;
}) {
  const toSign = [
    "ODIGO-HMAC-SHA256",
    opts.timestamp,
    opts.nonce,
    opts.method,
    opts.path,
    createHash("sha256").update(opts.raw).digest("hex"),
  ].join("\n");
  return `v1=${createHmac("sha256", opts.secret).update(toSign).digest("hex")}`;
}

async function crmRequest(method: "GET" | "POST", path: string, body?: unknown) {
  const base = process.env.ODIGO_CRM_URL;
  const secret = process.env.ODIGO_CRM_SIGNING_SECRET;
  if (!base || !secret) throw new Error("CRM is not configured");

  const raw = body === undefined ? "" : JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(18).toString("base64url");
  const signature = signRequest({ secret, method, path, raw, timestamp, nonce });

  const res = await fetch(base.replace(/\/$/, "") + path, {
    method,
    headers: {
      "X-Odigo-Timestamp": timestamp,
      "X-Odigo-Nonce": nonce,
      "X-Odigo-Signature": signature,
      ...(raw ? { "Content-Type": "application/json" } : {}),
    },
    body: raw || undefined,
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// The CRM refuses HTML in every field and rejects over-long values, so clean before sending.
const clean = (s: string, max: number) =>
  s.replace(/<[^>]*>/g, "").replace(/[<>]/g, "").trim().slice(0, max);

export type CrmLead = {
  name: string;
  email: string;
  company: string;
  trade: string;
  source: string;
  notes: string;
  marketingOptIn: boolean;
};

export function isCrmConfigured() {
  return Boolean(
    process.env.ODIGO_CRM_URL && process.env.ODIGO_CRM_SIGNING_SECRET
  );
}

export async function createWebsiteLead(lead: CrmLead) {
  const notes = [
    lead.notes,
    lead.source ? `How they heard about us: ${lead.source}` : "",
    `Marketing email opt-in: ${lead.marketingOptIn ? "Yes" : "No"}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  // No org ID in the path: the CRM files every website lead under Odigo SMB. No trailing slash (it redirects and breaks the signature).
  return crmRequest("POST", "/api/v1/clients", {
    name: clean(lead.company, 200),
    primary_contact: clean(lead.name, 200),
    email: clean(lead.email, 254),
    ...(lead.trade ? { industry: clean(lead.trade, 100) } : {}),
    notes: clean(notes, 2000),
    funnel_source: "website",
    source: "website",
  });
}
