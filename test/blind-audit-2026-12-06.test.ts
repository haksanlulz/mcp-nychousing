import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, __test, clearSodaCache } from "../server.js";

// Regression cases from an independent review of the query layer. Each one was
// written against the unfixed code and seen to fail first.

type Row = Record<string, unknown>;

let client: Client;
let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

/** Honour $limit and $offset, the way SODA does. */
function page(rows: unknown[], url: URL): unknown[] {
  const limit = Number(url.searchParams.get("$limit") ?? rows.length);
  const offset = Number(url.searchParams.get("$offset") ?? 0);
  return rows.slice(offset, offset + limit);
}

/** Route each request by dataset id. Unrouted aggregates read zero. */
function route(handlers: Record<string, (url: URL) => unknown[]>) {
  fetchMock.mockImplementation(async (url: URL) => {
    const id = /resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json/.exec(url.pathname)?.[1] ?? "";
    const h = handlers[id];
    if (h) return jsonResponse(h(url));
    const select = url.searchParams.get("$select") ?? "";
    if (select.includes("count(1)") && !url.searchParams.get("$group")) return jsonResponse([{ n: "0" }]);
    return jsonResponse([]);
  });
}

function urlsFor(dataset: string): URL[] {
  return fetchMock.mock.calls.map((c) => c[0] as URL).filter((u) => u.pathname.includes(dataset));
}

/** Document ids named in a `document_id in ('a','b')` / `document_id='a'` clause. */
function idsIn(where: string): string[] {
  const m = /document_id(?: in \(([^)]*)\)|='([^']*)')/.exec(where);
  if (!m) return [];
  if (m[2] != null) return [m[2]];
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

async function call(name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args });
}
function payload(result: any) {
  return JSON.parse(result.content[1].text);
}
function text(result: any): string {
  return result.content.map((c: any) => c.text).join("\n");
}

beforeEach(async () => {
  clearSodaCache();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  delete process.env.NYC_APP_TOKEN;
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  client = new Client({ name: "test", version: "1.0.0" }, { capabilities: {} });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const BRONX = { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" };

function registration(id: number): Row {
  return {
    registrationid: String(id),
    buildingid: String(100000 + id),
    boro: "BRONX",
    housenumber: "1520",
    streetname: "SEDGWICK AVENUE",
    lastregistrationdate: "2025-09-05T00:00:00.000",
  };
}

describe("true_owner: ACRIS enumeration and party reads", () => {
  // 1,001 document ids on one lot. Ids sort lexically, so the newest modern id
  // is the LAST one, past a single 1,000-row page of the legals.
  const ids = Array.from({ length: 1001 }, (_, i) => `20${String(i).padStart(14, "0")}`);
  const newest = ids[ids.length - 1];
  const master = (id: string): Row => ({
    document_id: id,
    doc_type: "DEED",
    recorded_datetime: id === newest ? "2026-01-01T00:00:00.000" : "2020-01-01T00:00:00.000",
  });
  const parties: Row[] = [
    ...Array.from({ length: 400 }, (_, i) => ({ document_id: newest, party_type: "1", name: `SELLER ${i}` })),
    { document_id: newest, party_type: "2", name: "BUYER LLC" },
  ];

  beforeEach(() => {
    route({
      "64uk-42ks": () => [{ address: "1520 SEDGWICK AVENUE", bbl: "2028800017", block: "2880", lot: "17", ownername: "OWNER" }],
      "8h5j-fqxa": (url) => page(ids.map((document_id) => ({ document_id })), url),
      "bnx9-e6tj": (url) => {
        const where = url.searchParams.get("$where") ?? "";
        let rows = idsIn(where).map(master);
        if (where.includes("doc_type like 'DEED%'")) rows = rows.filter((r) => String(r.doc_type).startsWith("DEED"));
        rows.sort((a, b) => String(b.recorded_datetime).localeCompare(String(a.recorded_datetime)));
        return page(rows, url);
      },
      "636b-3b5g": (url) => {
        const wanted = new Set(idsIn(url.searchParams.get("$where") ?? ""));
        return page(parties.filter((p) => wanted.has(String(p.document_id))), url);
      },
    });
  });

  it("finds the newest deed when it sorts past the first page of document ids", async () => {
    const body = payload(await call("true_owner", BRONX));
    expect(body.latest_deed.document_id).toBe(newest);
    expect(body.latest_deed.recorded_datetime).toBe("2026-01-01T00:00:00.000");
  });

  it("reads every party of a document, past one page", async () => {
    const body = payload(await call("true_owner", BRONX));
    expect(body.latest_deed.party_1).toHaveLength(400);
    expect(body.latest_deed.party_2).toEqual(["BUYER LLC"]);
  });
});

describe("true_owner: speculation watch and lot list", () => {
  it("filters the speculation watch list by borough before the row cap", async () => {
    route({
      "64uk-42ks": () => [{ address: "1520 SEDGWICK AVENUE", bbl: "2028800017", block: "2880", lot: "17", ownername: "OWNER" }],
    });
    await call("true_owner", BRONX);
    const [spec] = urlsFor("adax-9mit");
    expect(spec.searchParams.get("$where")).toContain("boro=2");
  });

  it("says when more lots matched than it lists", async () => {
    const lots = Array.from({ length: 7 }, (_, i) => ({
      address: `15 SEDGWICK AVENUE ${i}`, bbl: `20288000${10 + i}`, block: "2880", lot: String(10 + i), ownername: "OWNER",
    }));
    route({ "64uk-42ks": (url) => page(lots, url) });
    const body = payload(await call("true_owner", BRONX));
    expect(body.lots).toHaveLength(5);
    expect(body.lots_truncated).toBe(true);
  });
});

describe("registration caps are disclosed", () => {
  it("who_owns says when more registrations matched than it lists", async () => {
    const regs = Array.from({ length: 30 }, (_, i) => registration(i + 1));
    route({ "tesw-yqqr": (url) => page(regs, url) });
    const body = payload(await call("who_owns", BRONX));
    expect(body.registrations).toHaveLength(25);
    expect(body.registrations_truncated).toBe(true);
    expect(body.note).toMatch(/more than 25/i);
  });

  it("building_profile reads contacts for every registration it lists, and says when the list is capped", async () => {
    const regs = Array.from({ length: 12 }, (_, i) => registration(i + 1));
    route({ "tesw-yqqr": (url) => page(regs, url) });
    const body = payload(await call("building_profile", BRONX));
    expect(body.registrations).toHaveLength(10);
    expect(body.registrations_truncated).toBe(true);
    const contactWhere = urlsFor("feu5-w2e2")[0].searchParams.get("$where");
    expect(contactWhere).toBe("registrationid in (1,2,3,4,5,6,7,8,9,10)");
  });

  it("building_profile orders AEP records and says when AEP or vacate history is capped", async () => {
    const aep = Array.from({ length: 8 }, (_, i) => ({ aep_round: String(i), aep_start_date: `20${10 + i}-01-01T00:00:00.000` }));
    const vacate = Array.from({ length: 12 }, (_, i) => ({ vacate_order_number: String(i) }));
    route({
      "tesw-yqqr": () => [registration(1)],
      "hcir-3275": (url) => page(aep, url),
      "tb8q-a3ar": (url) => page(vacate, url),
    });
    const body = payload(await call("building_profile", BRONX));
    expect(urlsFor("hcir-3275")[0].searchParams.get("$order")).toBeTruthy();
    expect(body.aep.records).toHaveLength(5);
    expect(body.aep.truncated).toBe(true);
    expect(body.vacate_orders).toHaveLength(10);
    expect(body.vacate_orders_truncated).toBe(true);
  });
});

describe("landlord_portfolio: an empty borough result after a capped scan", () => {
  it("keeps the scan-truncation warning instead of asserting no registration is in the borough", async () => {
    const contacts = Array.from({ length: 1001 }, (_, i) => ({ registrationid: String(i + 1), type: "Agent", corporationname: "ACME" }));
    route({
      "feu5-w2e2": (url) =>
        url.searchParams.get("$select") === "count(1) as n" ? [{ n: "1001" }] : page(contacts, url),
      "tesw-yqqr": () => [],
    });
    const body = payload(await call("landlord_portfolio", { name: "ACME", borough: "Bronx" }));
    expect(body.found).toBe(false);
    expect(body.note).toMatch(/scanned the first 1000/);
    expect(body.note).not.toMatch(/none of their/);
  });
});

describe("dob_building: complaint dates are MM/DD/YYYY text", () => {
  it("orders the complaint page chronologically, not lexically", async () => {
    route({
      "eabe-havv": (url) => (url.searchParams.get("$group") ? [{ status: "ACTIVE", n: "2" }] : []),
    });
    await call("dob_building", BRONX);
    const detail = urlsFor("eabe-havv").find((u) => !u.searchParams.get("$group"))!;
    expect(detail.searchParams.get("$order")).toMatch(/^substring\(date_entered, ?7, ?4\) DESC/);
  });
});

describe("building_311: dataset coverage", () => {
  it("states that the dataset starts in 2020 and names the 2010-2019 dataset", async () => {
    route({});
    const body = payload(await call("building_311", { address: "1520 Sedgwick Avenue", borough: "Bronx" }));
    expect(body.coverage).toMatch(/2020-01-01/);
    expect(body.coverage).toMatch(/76ig-c548/);
  });
});

describe("house-number spellings", () => {
  it("a hyphenated number also tries the spaced spelling", () => {
    expect(__test.houseNumberVariants("120-15")).toEqual(["120-15", "120 15", "12015"]);
  });

  it("a spaced two-part number in a combined address is read as one house number", () => {
    expect(__test.addressHouseNumberVariants("120 15 Queens Boulevard", { hyphenateDigits: true })).toEqual([
      "120 15 Queens Boulevard",
      "120-15 Queens Boulevard",
      "12015 Queens Boulevard",
    ]);
  });

  it("a number followed by a numbered street is not read as a two-part house number", () => {
    expect(__test.addressHouseNumberVariants("34 59 Avenue", { hyphenateDigits: true })).toEqual(["34 59 Avenue"]);
  });
});

describe("argument types", () => {
  it.each([
    [{ ...BRONX, open_only: "true" }, /open_only/],
    [{ ...BRONX, violation_class: "Z" }, /violation_class/],
    [{ ...BRONX, house_number: { n: 1520 } }, /house_number/],
    [{ ...BRONX, limit: "many" }, /limit/],
  ])("rejects %j before querying", async (args, field) => {
    const res = await call("building_violations", args as Record<string, unknown>);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(field);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still accepts a numeric house number", async () => {
    route({});
    const res = await call("building_violations", { ...BRONX, house_number: 1520 });
    expect(res.isError).toBeFalsy();
  });
});

describe("protocol and transport errors", () => {
  it("an unknown tool name is an invalid-params error, not an unknown method", async () => {
    await expect(call("no_such_tool", {})).rejects.toMatchObject({ code: -32602 });
  });

  it("a query-error object returned with HTTP 200 is not retried", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: true, message: "bad SoQL" }));
    const res = await call("eviction_lookup", { borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("building_profile: a failed source", () => {
  it("comes back as an unavailable section while the rest of the profile and the timeline still return", async () => {
    fetchMock.mockImplementation(async (url: URL) => {
      if (url.pathname.includes("wvxf-dwi5")) {
        return { ok: false, status: 400, text: async () => JSON.stringify({ error: true, message: "dataset unavailable" }) };
      }
      if (url.pathname.includes("tesw-yqqr")) return jsonResponse([registration(1)]);
      if (url.pathname.includes("ygpa-z7cr") && url.searchParams.get("$group")) return jsonResponse([{ complaint_status: "OPEN", n: "3" }]);
      const select = url.searchParams.get("$select") ?? "";
      if (select.includes("count(1)") && !url.searchParams.get("$group")) return jsonResponse([{ n: "0" }]);
      return jsonResponse([]);
    });
    const res = await call("building_profile", { ...BRONX, include_timeline: true });
    expect(res.isError).toBeFalsy();
    const body = payload(res);
    expect(body.hpd_violations).toBeNull();
    expect(body.unavailable_sections.hpd_violations).toMatch(/dataset unavailable/);
    expect(body.hpd_complaints.total).toBe(3);
    expect(body.registered_with_hpd).toBe(true);
    expect(body.activity_timeline.partial).toBe(true);
    expect(body.activity_timeline.sources.hpd_violations.available).toBe(false);
  });

  it("is still an error when every source fails, since there is no profile to return", async () => {
    fetchMock.mockImplementation(async () => (
      { ok: false, status: 400, text: async () => JSON.stringify({ error: true, message: "dataset unavailable" }) }
    ));
    const res = await call("building_profile", { ...BRONX, include_timeline: true });
    expect(res.isError).toBe(true);
  });

  it("does not read as an empty building when a section is unavailable", async () => {
    fetchMock.mockImplementation(async (url: URL) => {
      if (url.pathname.includes("wvxf-dwi5")) {
        return { ok: false, status: 400, text: async () => JSON.stringify({ error: true, message: "dataset unavailable" }) };
      }
      const select = url.searchParams.get("$select") ?? "";
      if (select.includes("count(1)") && !url.searchParams.get("$group")) return jsonResponse([{ n: "0" }]);
      return jsonResponse([]);
    });
    const res = await call("building_profile", BRONX);
    expect(res.isError).toBeFalsy();
    const body = payload(res);
    expect(body.hpd_violations).toBeNull();
    expect(body.registered_with_hpd).toBe(false);
    expect(body.note).toMatch(/Could not read: hpd_violations/);
    expect(body.note).not.toMatch(/No rows matched/);
    expect(body.found_in_other_boroughs).toBeUndefined();
  });
});
