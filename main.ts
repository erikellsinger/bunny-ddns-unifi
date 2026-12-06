import * as BunnySDK from "@bunny.net/edgescript-sdk";
import process from "node:process";

// DynDNS-to-Bunny bridge for UniFi (inadyn).
//
// Expects GET /nic/update?hostname=<full hostname>&myip=<ip> with HTTP basic
// auth. Creates or updates the A record and replies "good"/"nochg" like a
// real DynDNS server, which is what inadyn wants to see.
//
// Environment variables / secrets:
//   ZoneId        (variable) numeric ID of the DNS zone, e.g. example.com
//   BunnyAccessKey (secret) account API access key
//   DdnsUser      (secret) username UniFi sends (pick anything)
//   DdnsPass      (secret) password UniFi sends (pick anything strong)

const API = "https://api.bunny.net";
const RECORD_TYPE_A = 0;
const DEFAULT_TTL = 120; // seconds, low so IP changes propagate fast

const ACCESS_KEY = process.env.BunnyAccessKey;
const AUTH_USER = process.env.DdnsUser;
const AUTH_PASS = process.env.DdnsPass;
const ZONE_ID = process.env.ZoneId;

interface DnsRecord {
  Id: number;
  Type: number;
  Name: string;
  Value: string;
  Ttl: number;
}

interface DnsZone {
  Id: number;
  Domain: string;
  Records: DnsRecord[] | null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function authorized(request: Request): boolean {
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Basic ")) {
    return false;
  }
  try {
    const decoded = atob(header.slice("Basic ".length));
    const separator = decoded.indexOf(":");
    if (separator === -1) {
      return false;
    }
    return (
      constantTimeEqual(decoded.slice(0, separator), AUTH_USER ?? "") &&
      constantTimeEqual(decoded.slice(separator + 1), AUTH_PASS ?? "")
    );
  } catch {
    return false;
  }
}

async function bunnyApi(path: string, init?: RequestInit): Promise<Response> {
  const headers: Record<string, string> = {
    AccessKey: ACCESS_KEY ?? "",
    "Content-Type": "application/json",
  };
  return fetch(`${API}${path}`, { ...init, headers });
}

BunnySDK.net.http.serve(async (request: Request): Promise<Response> => {
  const url = new URL(request.url);

  if (url.pathname !== "/nic/update") {
    return new Response("not found", { status: 404 });
  }
  if (!authorized(request)) {
    return new Response("badauth", { status: 401 });
  }

  const hostname = url.searchParams.get("hostname");
  const ip = url.searchParams.get("myip");
  if (!hostname || !ip) {
    return new Response("badparam", { status: 400 });
  }

  const zoneRes = await bunnyApi(`/dnszone/${ZONE_ID}`);
  if (!zoneRes.ok) {
    return new Response(`zone error ${zoneRes.status}`, { status: 502 });
  }
  const zone = (await zoneRes.json()) as DnsZone;

  // Full hostname (home.example.com) -> record name (home).
  const suffix = `.${zone.Domain}`;
  let name: string;
  if (hostname === zone.Domain) {
    name = "";
  } else if (hostname.endsWith(suffix)) {
    name = hostname.slice(0, -suffix.length);
  } else {
    return new Response("notzone", { status: 400 });
  }

  const existing = (zone.Records ?? []).find(
    (r) => r.Type === RECORD_TYPE_A && r.Name === name,
  );

  if (existing) {
    if (existing.Value === ip) {
      return new Response(`nochg ${ip}`);
    }
    const updateRes = await bunnyApi(`/dnszone/${ZONE_ID}/records/${existing.Id}`, {
      method: "POST",
      body: JSON.stringify({
        Id: existing.Id,
        Type: RECORD_TYPE_A,
        Name: name,
        Value: ip,
        Ttl: existing.Ttl || DEFAULT_TTL,
      }),
    });
    if (!updateRes.ok) {
      return new Response(`update error ${updateRes.status}`, { status: 502 });
    }
    return new Response(`good ${ip}`);
  }

  // A record does not exist yet: create it.
  const createRes = await bunnyApi(`/dnszone/${ZONE_ID}/records`, {
    method: "PUT",
    body: JSON.stringify({
      Type: RECORD_TYPE_A,
      Name: name,
      Value: ip,
      Ttl: DEFAULT_TTL,
    }),
  });
  if (!createRes.ok) {
    return new Response(`create error ${createRes.status}`, { status: 502 });
  }
  return new Response(`good ${ip}`);
});
