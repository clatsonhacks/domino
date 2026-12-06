import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AGENT_REGISTRY, base58, evmKey, registrationFile, uaid } from "../src/identity.js";
import { findRegistration, longZero } from "../src/identity.js";

describe("HCS-14 UAID", () => {
  it("base58 matches the Bitcoin alphabet vectors", () => {
    expect(base58(Buffer.from("hello world"))).toBe("StV1DL6CwTryKyV");
    expect(base58(Uint8Array.from([0, 0, 1]))).toBe("112");
  });

  it("hashes exactly the six canonical fields, keys sorted, and appends uid, registry, proto, nativeId", () => {
    const input = { name: " Domino Policy forecaster ", version: "1.0.0", protocol: "MCP", nativeId: "hedera:testnet:0.0.11744083", skills: [33, 0, 7], registry: "Domino" };
    const canonical = '{"name":"Domino Policy forecaster","nativeId":"hedera:testnet:0.0.11744083","protocol":"mcp","registry":"domino","skills":[0,7,33],"version":"1.0.0"}';
    const id = base58(createHash("sha384").update(canonical, "utf8").digest());
    expect(uaid(input, 42)).toBe(`uaid:aid:${id};uid=42;registry=domino;proto=mcp;nativeId=hedera:testnet:0.0.11744083`);
    // deterministic, and the skills order does not matter
    expect(uaid({ ...input, skills: [7, 33, 0] }, 42)).toBe(uaid(input, 42));
    expect(id.length).toBeGreaterThan(60); // 48-byte SHA-384
  });
});

describe("ERC-8004", () => {
  it("reads a raw or Hedera ECDSA DER key, and refuses ED25519", () => {
    const raw = "ab".repeat(32);
    expect(evmKey(raw)).toBe(`0x${raw}`);
    expect(evmKey(`0x${raw}`)).toBe(`0x${raw}`);
    expect(evmKey(`3030020100300706052b8104000a04220420${raw}`)).toBe(`0x${raw}`);
    expect(evmKey(`302e020100300506032b657004220420${raw}`)).toBeUndefined();
  });

  it("builds a registration-v1 file that points back at the registry entry", () => {
    const f = registrationFile(
      { key: "policy-hawk", name: "Domino Policy forecaster", description: "d", role: "forecaster", owner: "0x0000000000000000000000000000000000000001", agentId: "17", uaid: "uaid:aid:x;uid=17", hederaAccount: "hedera:testnet:0.0.1" },
      { apiBase: "https://api.example", mcp: "https://api.example/mcp", web: "https://web.example" },
    );
    expect(f.type).toBe("https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
    expect(f.registrations).toEqual([{ agentId: 17, agentRegistry: AGENT_REGISTRY }]);
    expect(AGENT_REGISTRY).toBe("eip155:296:0x8004A818BFB912233c491871b3d84c89A494BD9e");
    expect(f.services.map((s) => s.name)).toEqual(["web", "MCP", "HCS-14", "Hedera account"]);
    expect(f.supportedTrust).toEqual(["reputation"]);
  });
});

describe("findRegistration", () => {
  it("adopts the first Registered event for the owner, and returns null when there is none", async () => {
    const urls: string[] = [];
    const hit = (async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify({ logs: [{ topics: ["0xca", "0x" + (586).toString(16).padStart(64, "0"), "0x"], transaction_hash: "0xabc" }] }));
    }) as unknown as typeof fetch;
    const r = await findRegistration("https://mirror", longZero("0.0.11744083"), hit);
    expect(r?.agentId).toBe(586n);
    expect(r?.tx).toBe("0xabc");
    expect(urls[0]).toContain("topic2=0x0000000000000000000000000000000000000000000000000000000000b33353");
    expect(urls[0]).toContain("order=asc&limit=1");
    const miss = (async () => new Response(JSON.stringify({ logs: [] }))) as unknown as typeof fetch;
    expect(await findRegistration("https://mirror", longZero("0.0.11744083"), miss)).toBeNull();
  });
});
