import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

// The planted phone is in the fictional 555-01xx range; it is built from parts so a phone-shape leak scanner does not flag this file itself.
const planted = [
  "Plantedname Zzyxq", ["+1", "555", "010", "4477"].join(" "), "planted.zzyxq@example.invalid",
  "4477 Plantedname Ave", "PLANTED-BODY-7c1e", "sk-PLANTED-0000-not-a-real-key",
];
const payload = planted.join(" | ");
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const knobs = ["SODA_HTTP_ATTEMPTS", "SODA_CACHE_TTL_MS", "SODA_CACHE_MAX"];

// Explicit inventory of every user-fillable string, including constrained ones.
// tools/list is checked against this table so new arguments require coverage.
const fields: Record<string, string[]> = {
  building_violations: ["house_number", "street", "borough", "violation_class", "since"],
  building_complaints: ["house_number", "street", "borough", "since"],
  who_owns: ["house_number", "street", "borough"],
  landlord_portfolio: ["name", "borough"],
  landlord_litigation: ["house_number", "street", "borough", "respondent", "case_status"],
  eviction_lookup: ["court_index_number", "address", "borough", "since"],
  building_profile: ["house_number", "street", "borough", "timeline_since"],
  true_owner: ["house_number", "street", "borough"],
  dob_building: ["house_number", "street", "borough"],
  building_311: ["address", "borough", "complaint_type", "since"],
};
const constrained = new Set(["borough", "since", "timeline_since", "violation_class"]);
const base = (name: string): Record<string, unknown> => name === "landlord_portfolio"
  ? { name: "Example owner", borough: "Bronx" }
  : name === "eviction_lookup" || name === "building_311"
    ? { address: "4477 Example Avenue", borough: "Bronx" }
    : { house_number: "4477", street: "Example Avenue", borough: "Bronx",
        ...(name === "building_profile" ? { include_timeline: true } : {}) };

describe("ALL-5 log privacy", () => {
  let captured: string[];
  let client: Client | undefined;
  let server: ReturnType<typeof import("../server.js").createServer> | undefined;
  let mod: typeof import("../server.js");
  let fetchMock: ReturnType<typeof vi.fn>;

  function assertPrivate() {
    const output = captured.join("");
    for (const value of planted) {
      expect(output.toLowerCase()).not.toContain(value.toLowerCase());
      // Also catches uppercasing, punctuation removal and a compact phone.
      expect(compact(output)).not.toContain(compact(value));
    }
  }

  beforeEach(async () => {
    captured = [];
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation(((chunk: string | Uint8Array) => {
        captured.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
        return true;
      }) as typeof stream.write);
    }
    vi.stubEnv("NYC_APP_TOKEN", planted[5]);
    vi.stubEnv("SODA_HTTP_ATTEMPTS", "1");
    vi.stubEnv("SODA_CACHE_TTL_MS", "0");
    vi.stubEnv("SODA_CACHE_MAX", "300");
    fetchMock = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    mod = await import("../server.js");
  });

  afterEach(async () => {
    await client?.close();
    await server?.close();
    client = undefined;
    server = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function connect() {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "log-privacy-test", version: "1.0.0" });
    server = mod.createServer();
    await Promise.all([server.connect(st), client.connect(ct)]);
    return client;
  }

  it("inventories every tool string argument without changing the snapshot", async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    const actual = Object.fromEntries(tools.map(t => [t.name,
      Object.entries(t.inputSchema.properties ?? {})
        .filter(([, schema]) => (schema as { type?: string }).type === "string")
        .map(([key]) => key),
    ]));
    expect(actual).toEqual(fields);
    assertPrivate();
  });

  for (const [name, args] of Object.entries(fields)) {
    for (const field of args) {
      it(`${name}.${field}: planted text stays out of logs on ${constrained.has(field) ? "validation refusal" : "success and upstream failure"}`, async () => {
        const c = await connect();
        const input = { ...base(name), [field]: payload };
        if (!constrained.has(field)) {
          const result = await c.callTool({ name, arguments: input });
          expect(result.isError).not.toBe(true);
          expect(fetchMock).toHaveBeenCalled();
          assertPrivate();
          fetchMock.mockClear();
          // A permanent upstream refusal, with an echoed query/body/secret.
          fetchMock.mockImplementation(async () => new Response(
            JSON.stringify({ error: true, message: payload }), { status: 400 },
          ));
        }
        const failed = await c.callTool({ name, arguments: input });
        expect(failed.isError).toBe(true);
        if (constrained.has(field)) expect(fetchMock).not.toHaveBeenCalled();
        else expect(fetchMock).toHaveBeenCalled();
        assertPrivate();
      }, 30_000);
    }
  }

  it.each(knobs)("%s: import-time warning drops planted data and tokens", async knob => {
    vi.stubEnv(knob, payload);
    vi.resetModules();
    await import("../server.js");
    expect(captured.join("")).toContain(knob);
    assertPrivate();
    expect(captured).toHaveLength(1);
    expect(JSON.parse(captured[0])).toMatchObject({
      event: "invalid_environment_integer", setting: knob,
      minimum: expect.any(Number), fallback: expect.any(Number),
    });
  });
});
