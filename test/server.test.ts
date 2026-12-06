import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, __test, clearSodaCache } from "../server.js";

// ---------------------------------------------------------------------------
// Fixtures: real NYC Open Data (SODA) row shapes. Detail/list and aggregate
// queries both return a bare JSON array; errors return { error: true, message }.
// Building example: 1520 Sedgwick Avenue, Bronx.
// ---------------------------------------------------------------------------

const VIOLATION_ROW = {
  violationid: "19051745",
  buildingid: "108415",
  registrationid: "221729",
  boroid: "2",
  boro: "BRONX",
  housenumber: "1520",
  streetname: "SEDGWICK AVENUE",
  zip: "10453",
  apartment: "2D",
  story: "2",
  class: "C",
  inspectiondate: "2026-07-04T00:00:00.000",
  novdescription: "HMC ADM CODE: § 27-2017.4 ABATE THE INFESTATION CONSISTING OF MICE IN THE ENTIRE APARTMENT",
  novissueddate: "2026-07-06T00:00:00.000",
  currentstatus: "NOTICE OF ISSUANCE SENT TO TENANT",
  novtype: "Original",
  violationstatus: "Open",
  rentimpairing: "N",
};
const VIOLATION_SUMMARY = [
  { class: "A", n: "202" },
  { class: "B", n: "550" },
  { class: "C", n: "281" },
  { class: "I", n: "3" },
];

const COMPLAINT_ROW = {
  received_date: "2026-06-26T10:14:32.000",
  problem_id: "28894796",
  complaint_id: "14863019",
  building_id: "108415",
  borough: "BRONX",
  house_number: "1520",
  street_name: "SEDGWICK AVENUE",
  post_code: "10453",
  apartment: "2D",
  unit_type: "APARTMENT",
  space_type: "ENTIRE APARTMENT",
  type: "EMERGENCY",
  major_category: "HEAT/HOT WATER",
  minor_category: "APARTMENT ONLY",
  problem_code: "NO HEAT",
  complaint_status: "OPEN",
  complaint_status_date: "2026-06-27T09:00:00.000",
  problem_status: "OPEN",
  problem_status_date: "2026-06-27T09:00:00.000",
  status_description: "The complaint is open.",
};
const COMPLAINT_SUMMARY = [
  { complaint_status: "CLOSE", n: "120" },
  { complaint_status: "OPEN", n: "8" },
];

const REGISTRATION_ROW = {
  registrationid: "221729",
  buildingid: "108415",
  boroid: "2",
  boro: "BRONX",
  housenumber: "1520",
  streetname: "SEDGWICK AVENUE",
  zip: "10453",
  bin: "2009171",
  communityboard: "5",
  lastregistrationdate: "2025-09-05T00:00:00.000",
  registrationenddate: "2026-09-01T00:00:00.000",
};
// Real column shapes, synthetic people. HPD registration contacts are public
// record, but there is no reason to ship a real person's name inside a published
// package, and the assertions below test grouping and the SoQL name
// concatenation rather than any particular name. The corporate entity stays
// because it matches the worked example in the README.
const CONTACT_ROWS = [
  {
    registrationcontactid: "22172903",
    registrationid: "221729",
    type: "CorporateOwner",
    corporationname: "WFHA 1520 SEDGWICK LP",
    businesshousenumber: "43-55",
    businessstreetname: "11TH STREET",
    businesscity: "LIC",
    businessstate: "NY",
    businesszip: "11101",
  },
  {
    registrationcontactid: "22172904",
    registrationid: "221729",
    type: "Agent",
    corporationname: "M H R MANAGEMENT INC",
    firstname: "DANA",
    lastname: "REYES",
    businesshousenumber: "43-55",
    businessstreetname: "11TH STREET",
    businesscity: "LIC",
    businessstate: "NY",
    businesszip: "11101",
  },
  {
    registrationcontactid: "22172913",
    registrationid: "221729",
    type: "SiteManager",
    firstname: "MARCO",
    lastname: "OKONJO",
  },
];

// landlord_portfolio: the Sedgwick corporate owner also holding a second,
// synthetic building (real column shapes, placeholder values) so the reverse
// lookup's fan-out is exercised.
const PORTFOLIO_REGISTRATION_ROW_2 = {
  registrationid: "330001",
  buildingid: "300001",
  boroid: "4",
  boro: "QUEENS",
  housenumber: "120-15",
  streetname: "EXAMPLE STREET",
  zip: "11415",
  bin: "4000001",
  communityboard: "9",
  lastregistrationdate: "2025-08-01T00:00:00.000",
  registrationenddate: "2026-09-01T00:00:00.000",
};
const PORTFOLIO_CONTACT_MATCHES = [
  {
    registrationcontactid: "22172903",
    registrationid: "221729",
    type: "CorporateOwner",
    corporationname: "WFHA 1520 SEDGWICK LP",
    businesshousenumber: "43-55",
    businessstreetname: "11TH STREET",
    businesscity: "LIC",
    businessstate: "NY",
    businesszip: "11101",
  },
  {
    registrationcontactid: "33000101",
    registrationid: "330001",
    type: "CorporateOwner",
    corporationname: "WFHA 1520 SEDGWICK LP",
    businesshousenumber: "43-55",
    businessstreetname: "11TH STREET",
    businesscity: "LIC",
    businessstate: "NY",
    businesszip: "11101",
  },
];

const LITIGATION_ROWS = [
  {
    litigationid: "75707",
    buildingid: "1296",
    boroid: "2",
    housenumber: "1694",
    streetname: "WALTON AVENUE",
    zip: "10457",
    casetype: "Tenant Action",
    caseopendate: "2019-05-01T00:00:00.000",
    casestatus: "CLOSED",
    casejudgement: "NO",
    findingofharassment: "No",
    findingdate: "",
    penalty: "",
    respondent: "M 1695 G C LLC",
  },
  {
    litigationid: "426102",
    buildingid: "1297",
    boroid: "2",
    housenumber: "2084",
    streetname: "CRESTON AVENUE",
    zip: "10453",
    casetype: "Comprehensive",
    caseopendate: "2022-02-01T00:00:00.000",
    casestatus: "OPEN",
    casejudgement: "NO",
    findingofharassment: "Yes",
    findingdate: "2022-09-01T00:00:00.000",
    penalty: "1000",
    respondent: "2084 CRESTON AVENUE REALTY LLC",
  },
];

// Queens stores hyphenated house numbers (e.g. "120-15"); a user who types
// "12015" or "120 15" must still match instead of getting a silent zero.
// Placeholder street, not a real address.
const QUEENS_VIOLATION_ROW = {
  violationid: "20000001",
  buildingid: "300001",
  registrationid: "330001",
  boroid: "4",
  boro: "QUEENS",
  housenumber: "120-15",
  streetname: "EXAMPLE STREET",
  zip: "11415",
  apartment: "3B",
  class: "B",
  inspectiondate: "2026-05-10T00:00:00.000",
  novdescription: "HMC ADM CODE: SAMPLE HAZARDOUS VIOLATION",
  currentstatus: "VIOLATION OPEN",
  violationstatus: "Open",
  rentimpairing: "N",
};
const QUEENS_VIOLATION_SUMMARY = [
  { class: "A", n: "4" },
  { class: "B", n: "9" },
];

// Synthetic row: real column shape, placeholder values (not a real eviction).
const EVICTION_ROW = {
  court_index_number: "123456/24",
  docket_number: "70001",
  eviction_address: "123 EXAMPLE AVENUE APT 1A",
  eviction_apt_num: "1A",
  executed_date: "2025-09-17T00:00:00.000",
  marshal_first_name: "Jordan",
  marshal_last_name: "Marshal",
  residential_commercial_ind: "Residential",
  borough: "BRONX",
  eviction_zip: "10458",
  ejectment: "Not an Ejectment",
  eviction_possession: "Possession",
};

// ---------------------------------------------------------------------------
// Test harness
// ---------------------------------------------------------------------------

let client: Client;
let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return { ok: init.ok ?? true, status: init.status ?? 200, text: async () => JSON.stringify(body) };
}
function textResponse(text: string, init: { ok?: boolean; status?: number } = {}) {
  return { ok: init.ok ?? true, status: init.status ?? 200, text: async () => text };
}

/**
 * A fetch stub that HONOURS $limit and $offset. A stub that hands back every
 * fixture row regardless of the query cannot fail on a paging or cap bug — the
 * portfolio truncation (a chunk capped at its own id count) passed a green
 * suite for exactly that reason.
 */
function pagedRows(rows: unknown[]) {
  return async (url: URL) => {
    const limit = Number(url.searchParams.get("$limit") ?? rows.length);
    const offset = Number(url.searchParams.get("$offset") ?? 0);
    return jsonResponse(rows.slice(offset, offset + limit));
  };
}

/** URL passed to the Nth fetch call (0-based). */
function urlOf(i: number): URL {
  const call = fetchMock.mock.calls[i];
  if (!call) throw new Error(`fetch call ${i} did not happen`);
  return call[0] as URL;
}
function lastUrl(): URL {
  return urlOf(fetchMock.mock.calls.length - 1);
}
function whereOf(i: number): string {
  return urlOf(i).searchParams.get("$where") ?? "";
}
/** Socrata id of the marshal-evictions dataset (DATASET.evictions). */
const EVICTIONS_DATASET = "6z8x-wfk4";
/** $where of the first fetch against a dataset, found by id rather than by
 *  call index: which call is Nth depends on how many optional sections the
 *  mocked rows let the handler skip. */
function whereOfDataset(dataset: string): string {
  const i = fetchMock.mock.calls.findIndex((c) => String((c[0] as URL).pathname).includes(dataset));
  if (i < 0) throw new Error(`no fetch against ${dataset}`);
  return whereOf(i);
}
function lastInit(): { headers: Record<string, string> } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error("fetch was not called");
  return call[1] as { headers: Record<string, string> };
}
async function call(name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args });
}
function payload(result: any) {
  return JSON.parse(result.content[1].text);
}

beforeEach(() => clearSodaCache());

beforeEach(async () => {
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
  delete process.env.NYC_APP_TOKEN;
});

// ---------------------------------------------------------------------------
// Registration + helpers
// ---------------------------------------------------------------------------

describe("tool registration", () => {
  it("lists exactly the ten documented tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "building_311",
      "building_complaints",
      "building_profile",
      "building_violations",
      "dob_building",
      "eviction_lookup",
      "landlord_litigation",
      "landlord_portfolio",
      "true_owner",
      "who_owns",
    ]);
    for (const t of tools) expect(t.inputSchema.type).toBe("object");
  });

  // The dispatch table is a plain object literal, so every Object.prototype member resolved as a "tool":
  // "constructor" answered isError:false with the caller's own arguments, a made-up city record presented as a
  // real one (MCP security audit 2026-11-25; mcp-courtwatch had the same bug and the same fix).
  it.each(["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf"])(
    "does not dispatch the inherited property %s as a tool",
    async (name) => {
      await expect(call(name, { violations: [{ class: "C" }] })).rejects.toThrow(/Unknown tool/);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("borough resolution + SoQL escaping (unit)", () => {
  it("maps names, abbreviations, and codes to the right boro text and boroid", () => {
    expect(__test.resolveBorough("Bronx")).toMatchObject({ id: 2, text: "BRONX" });
    expect(__test.resolveBorough("bk")).toMatchObject({ id: 3, text: "BROOKLYN" });
    expect(__test.resolveBorough("new york")).toMatchObject({ id: 1, text: "MANHATTAN" });
    expect(__test.resolveBorough("5")).toMatchObject({ id: 5, text: "STATEN ISLAND" });
  });
  it("expands eviction aliases for the mixed borough/county column", () => {
    expect(__test.resolveBorough("Brooklyn").evictionAliases).toEqual(["BROOKLYN", "KINGS"]);
    expect(__test.resolveBorough("Manhattan").evictionAliases).toEqual(["MANHATTAN", "NEW YORK"]);
  });
  it("throws on an unknown borough", () => {
    expect(() => __test.resolveBorough("Camden")).toThrow(/Unrecognized borough/);
  });

  // "NYC"/"NY" name the whole city, not Manhattan. They must NOT silently
  // resolve to Manhattan (which would return one borough's data city-wide).
  it("rejects city-wide NY/NYC as ambiguous instead of silently mapping to Manhattan", () => {
    for (const input of ["NYC", "NY", "nyc", "New York City"]) {
      expect(() => __test.resolveBorough(input)).toThrow(/ambiguous|whole city/i);
    }
    // Real single-borough references still resolve (New York County = Manhattan).
    expect(__test.resolveBorough("New York")).toMatchObject({ id: 1, text: "MANHATTAN" });
    expect(__test.resolveBorough("NEWYORK")).toMatchObject({ id: 1, text: "MANHATTAN" });
    expect(__test.resolveBorough("1")).toMatchObject({ id: 1, text: "MANHATTAN" });
    expect(__test.resolveBorough("Manhattan")).toMatchObject({ id: 1, text: "MANHATTAN" });
  });

  it("escapes single quotes in a LIKE value (SoQL injection guard)", () => {
    expect(__test.likeCI("respondent", "O'Brien")).toBe("upper(respondent) like '%O''BRIEN%'");
  });

  // % and _ are LIKE wildcards; unescaped user input would widen the match
  // (e.g. "100%" matching everything). SoQL uses backslash as the LIKE escape char.
  it("escapes LIKE wildcards (%, _) and backslash in the user portion", () => {
    expect(__test.likeCI("respondent", "100%_off")).toBe("upper(respondent) like '%100\\%\\_OFF%'");
    // A literal backslash the user typed is doubled so it stays literal.
    expect(__test.likeCI("streetname", "a\\b")).toBe("upper(streetname) like '%A\\\\B%'");
    // The outer %...% (our substring wildcards) are preserved; only the user text is escaped.
    expect(__test.likeCI("streetname", "217 STREET")).toBe("upper(streetname) like '%217 STREET%'");
  });
});

// ---------------------------------------------------------------------------
// building_violations
// ---------------------------------------------------------------------------

describe("building_violations", () => {
  it("returns a server-side class summary plus normalized rows", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(VIOLATION_SUMMARY)); // aggregate
    fetchMock.mockResolvedValueOnce(jsonResponse([VIOLATION_ROW])); // detail
    const body = payload(await call("building_violations", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.summary.total_matching).toBe(1036);
    expect(body.summary.by_class).toEqual({ A: 202, B: 550, C: 281, I: 3 });
    expect(body.returned).toBe(1);
    const v = body.results[0];
    expect(v.violation_id).toBe("19051745");
    expect(v.class).toBe("C");
    expect(v.is_open).toBe(true);
    expect(v.rent_impairing).toBe(false);
    expect(v.description).toContain("MICE");

    // Detail query shape: exact house number, boro text, street substring, ordered.
    expect(urlOf(1).pathname).toContain("wvxf-dwi5.json");
    const w = whereOf(1);
    expect(w).toContain("upper(housenumber)='1520'");
    expect(w).toContain("boro='BRONX'");
    expect(w).toContain("upper(streetname) like '%SEDGWICK AVENUE%'");
    expect(urlOf(1).searchParams.get("$order")).toBe("inspectiondate DESC");
  });

  it("RED LEG: a page of rows says it is a page — default 25, and the note names the total", async () => {
    // A 100-row default put ~31K tokens of NOV text into one model turn for a
    // question the summary had already answered. The summary is the count; the
    // rows are a page, and the payload has to say so or a reader treats the
    // page as the whole.
    fetchMock.mockResolvedValueOnce(jsonResponse(VIOLATION_SUMMARY)); // 1036 total
    fetchMock.mockResolvedValueOnce(jsonResponse(Array.from({ length: 25 }, () => VIOLATION_ROW)));
    const body = payload(await call("building_violations", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
    expect(urlOf(1).searchParams.get("$limit")).toBe("25");
    expect(body.returned).toBe(25);
    expect(body.summary.total_matching).toBe(1036);
    expect(String(body.note)).toMatch(/25 newest of 1036 matching violations/);
    expect(String(body.note)).toMatch(/summary counts all 1036/);
    expect(String(body.note)).toMatch(/raise limit/i);
  });

  it("a page that holds every match carries no page note", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ class: "C", n: "1" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse([VIOLATION_ROW]));
    const body = payload(await call("building_violations", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
    expect(body.returned).toBe(1);
    expect(body.note).toBeUndefined();
  });

  it("applies open_only, class, and since filters to the query", async () => {
    fetchMock.mockResolvedValue(jsonResponse([])); // both calls
    await call("building_violations", {
      house_number: "1520",
      street: "Sedgwick Avenue",
      borough: "BX",
      open_only: true,
      violation_class: "c",
      since: "2026-01-01",
    });
    const w = whereOf(0);
    expect(w).toContain("upper(violationstatus)='OPEN'");
    expect(w).toContain("upper(class)='C'");
    expect(w).toContain("inspectiondate >= '2026-01-01T00:00:00'");
  });

  it("handles a building with no violations cleanly", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    const body = payload(await call("building_violations", { house_number: "1", street: "Nowhere St", borough: "Queens" }));
    expect(body.summary.total_matching).toBe(0);
    expect(body.returned).toBe(0);
    expect(body.results).toEqual([]);
  });

  it("errors (no network) when a required address part is missing", async () => {
    const res: any = await call("building_violations", { house_number: "1520", borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/street is required/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown argument with a near-miss, before any network call", async () => {
    const res: any = await call("building_violations", { house_number: "1", street: "X", borough: "Bronx", sinse: "2026-01-01" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/building_violations does not accept "sinse" \(did you mean "since"\?\)/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a malformed since date without calling the API", async () => {
    const res: any = await call("building_violations", { house_number: "1", street: "X", borough: "Bronx", since: "01/2026" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/YYYY-MM-DD/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["2026-02-30", "2025-02-29", "2026-04-31", "2026-13-01", "0000-01-01"])(
    "rejects impossible calendar date %s before querying", async (since) => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      for (const name of ["building_violations", "building_complaints", "eviction_lookup", "building_311"]) {
        const args = name.startsWith("building_") && name !== "building_311"
          ? { house_number: "1520", street: "Sedgwick", borough: "Bronx", since }
          : { address: "1520 Sedgwick", borough: "Bronx", since };
        const res: any = await call(name, args);
        expect(res.isError).toBe(true);
        expect(res.content[1].text).toMatch(/real calendar date/);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("accepts a leap day without shifting it", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const res: any = await call("eviction_lookup", { borough: "Bronx", since: "2024-02-29" });
    expect(res.isError).not.toBe(true);
    expect(whereOf(0)).toContain("2024-02-29T00:00:00");
  });

  // A tool call with the city-wide "NYC"/"NY" must error, not silently query
  // Manhattan and report it as if it were the whole city.
  it("does not silently treat NYC/NY as Manhattan; errors before any network call", async () => {
    for (const borough of ["NYC", "NY"]) {
      const res: any = await call("building_violations", { house_number: "1520", street: "Sedgwick Avenue", borough });
      expect(res.isError).toBe(true);
      expect(res.content[1].text).toMatch(/ambiguous|whole city/i);
      expect(res.content[1].text).not.toMatch(/MANHATTAN'/); // no silent Manhattan substitution
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Queens hyphenated house numbers: HPD stores them hyphenated (e.g. "120-15");
// a user typing "12015" / "120 15" must be retried against the stored form
// instead of reading as a clean building.
// ---------------------------------------------------------------------------

describe("house-number hyphenation (Queens silent-zero)", () => {
  it("houseNumberVariants: hyphenates plain Queens digits before the last two", () => {
    // Queens (hyphenateDigits): plain "12015" -> also try "120-15".
    expect(__test.houseNumberVariants("12015", { hyphenateDigits: true })).toEqual(["12015", "120-15"]);
    // Spaced/hyphenated input normalizes across separators regardless of borough.
    expect(__test.houseNumberVariants("120 15")).toEqual(["120 15", "120-15", "12015"]);
    expect(__test.houseNumberVariants("120-15")).toEqual(["120-15", "120 15", "12015"]);
    // Non-Queens plain digits are left alone (no spurious "15-20" for "1520").
    expect(__test.houseNumberVariants("1520")).toEqual(["1520"]);
    expect(__test.houseNumberVariants("1520", { hyphenateDigits: true })).toEqual(["1520", "15-20"]);
  });

  it("building_violations retries a de-hyphenated Queens number and finds the building", async () => {
    // Literal "12015" summary returns empty (silent zero) ...
    fetchMock.mockResolvedValueOnce(jsonResponse([]));
    // ... retry with the stored "120-15" hits the summary ...
    fetchMock.mockResolvedValueOnce(jsonResponse(QUEENS_VIOLATION_SUMMARY));
    // ... then the detail page is fetched with the matched spelling.
    fetchMock.mockResolvedValueOnce(jsonResponse([QUEENS_VIOLATION_ROW]));

    const body = payload(await call("building_violations", { house_number: "12015", street: "Example Street", borough: "Queens" }));

    // Not a silent zero: it found the real building's 13 violations.
    expect(body.summary.total_matching).toBe(13);
    expect(body.summary.by_class).toEqual({ A: 4, B: 9 });
    expect(body.returned).toBe(1);
    // The detail query used the stored hyphenated house number.
    expect(whereOf(2)).toContain("upper(housenumber)='120-15'");
    // The response surfaces the correction to the caller.
    expect(body.query.house_number).toBe("120-15");
    expect(body.query.house_number_searched).toBe("12015");
    expect(body.note).toMatch(/120-15|hyphenat/i);
  });

  it("addressHouseNumberVariants rewrites only the leading house-number token", () => {
    expect(__test.addressHouseNumberVariants("12015 Queens Boulevard", { hyphenateDigits: true })).toEqual([
      "12015 Queens Boulevard",
      "120-15 Queens Boulevard",
    ]);
    // Not a house number: left alone rather than rewritten into another address.
    expect(__test.addressHouseNumberVariants("Queens Boulevard", { hyphenateDigits: true })).toEqual(["Queens Boulevard"]);
    expect(__test.addressHouseNumberVariants("1520 Sedgwick Avenue")).toEqual(["1520 Sedgwick Avenue"]);
  });

  // DOB and 311 both store the outer-borough spelling (live 2026-09-14:
  // 3h2n-5cm9 holds "59-11"/"90-15" on QUEENS BLVD; erm2-nwe9 holds
  // "107-36 QUEENS BOULEVARD"), and both used to ship a prose note telling the
  // caller to retry by hand instead of probing.
  it("dob_building retries the hyphenated spelling and names the winner", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([])) // violations summary, literal "9015": zero
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "4" }])) // "90-15": hit
      .mockResolvedValueOnce(jsonResponse([{ number: "V1", violation_category: "V-DOB VIOLATION - ACTIVE" }])) // detail
      .mockResolvedValueOnce(jsonResponse([])) // complaints summary, literal: zero
      .mockResolvedValueOnce(jsonResponse([{ status: "ACTIVE", n: "2" }])) // "90-15": hit
      .mockResolvedValueOnce(jsonResponse([{ complaint_number: "5551", status: "ACTIVE" }])); // detail
    const body = payload(await call("dob_building", { house_number: "9015", street: "Queens Blvd", borough: "Queens" }));

    // The second spelling was attempted, for BOTH sections.
    expect(whereOf(0)).toContain("upper(house_number)='9015'");
    expect(whereOf(1)).toContain("upper(house_number)='90-15'");
    expect(whereOf(3)).toContain("upper(house_number)='9015'");
    expect(whereOf(4)).toContain("upper(house_number)='90-15'");
    // Not a silent zero.
    expect(body.violations.total_matching).toBe(4);
    expect(body.complaints.total_matching).toBe(2);
    // The detail page uses the winning spelling.
    expect(whereOf(2)).toContain("upper(house_number)='90-15'");
    // And the winner is named.
    expect(body.query.house_number_matched).toEqual({ violations: "90-15", complaints: "90-15" });
    expect(body.note).toMatch(/90-15/);
  });

  it("building_311 retries the hyphenated address and names the winner", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([])) // literal "10736 Queens Boulevard": zero
      .mockResolvedValueOnce(jsonResponse([{ status: "CLOSED", n: "11" }])) // "107-36 ...": hit
      .mockResolvedValueOnce(jsonResponse([{ unique_key: "1", complaint_type: "HEAT/HOT WATER", status: "CLOSED" }]));
    const body = payload(await call("building_311", { address: "10736 Queens Boulevard", borough: "Queens" }));

    // Both probes are count-only and keep the $q narrowing.
    expect(urlOf(0).searchParams.get("$q")).toBe("10736 Queens Boulevard");
    expect(urlOf(0).searchParams.get("$select")).toContain("count(1)");
    expect(urlOf(1).searchParams.get("$q")).toBe("107-36 Queens Boulevard");
    expect(whereOf(1)).toContain("upper(incident_address) like '%107-36 QUEENS BOULEVARD%'");
    // Not a silent zero, and the detail page rides the winning spelling.
    expect(body.summary.total_matching).toBe(11);
    expect(urlOf(2).searchParams.get("$q")).toBe("107-36 Queens Boulevard");
    expect(body.query.address).toBe("107-36 Queens Boulevard");
    expect(body.query.address_searched).toBe("10736 Queens Boulevard");
    expect(body.note).toMatch(/107-36/);
  });

  // Stopping at the first match is right for the retry, and it means the rest
  // went unqueried. Live 2026-09-14 on 3h2n-5cm9, boro='4', street like
  // '%QUEENS BOULEVARD%': house_number '9015' returns 12 DOB violations and
  // '90-15' returns 383. Neither matchedVariant note fires there — the spelling
  // passed IS the one that matched — so the larger set is invisible.
  it("dob_building says which spellings went unqueried when the literal matched", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "12" }])) // "9015" hits
      .mockResolvedValueOnce(jsonResponse([{ number: "V1", violation_category: "V-DOB VIOLATION - ACTIVE" }]))
      .mockResolvedValueOnce(jsonResponse([{ status: "ACTIVE", n: "1" }])) // complaints "9015" hits
      .mockResolvedValueOnce(jsonResponse([{ complaint_number: "5551", status: "ACTIVE" }]));
    const body = payload(await call("dob_building", { house_number: "9015", street: "Queens Blvd", borough: "Queens" }));

    // "90-15" was generated and never sent: 2 summaries + 2 detail pages.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(whereOf(0)).toContain("upper(house_number)='9015'");
    expect(body.violations.total_matching).toBe(12);
    expect(String(body.note)).toContain("90-15");
    expect(String(body.note)).toMatch(/never sent/);
    expect(String(body.note)).toMatch(/violations stopped at "9015", leaving 90-15/);
    expect(String(body.note)).toMatch(/complaints stopped at "9015", leaving 90-15/);
  });

  // The note is per section, not per tool: a section that found nothing already
  // tried every spelling, so naming it would be a false claim.
  it("dob_building names only the section that stopped early", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "12" }])) // viol "9015" hits
      .mockResolvedValueOnce(jsonResponse([{ number: "V1", violation_category: "V-DOB VIOLATION - ACTIVE" }]))
      .mockResolvedValueOnce(jsonResponse([])) // complaints "9015": zero
      .mockResolvedValueOnce(jsonResponse([])); // complaints "90-15": zero too, so nothing untried
    const body = payload(await call("dob_building", { house_number: "9015", street: "Queens Blvd", borough: "Queens" }));

    expect(String(body.note)).toMatch(/violations stopped at "9015", leaving 90-15/);
    expect(String(body.note)).not.toMatch(/complaints stopped at/);
  });

  it("dob_building says nothing about unqueried spellings when there are none", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "4" }]))
      .mockResolvedValueOnce(jsonResponse([{ number: "V1" }]))
      .mockResolvedValueOnce(jsonResponse([{ status: "ACTIVE", n: "2" }]))
      .mockResolvedValueOnce(jsonResponse([{ complaint_number: "5551" }]));
    // Bronx: only one spelling is generated for a plain number.
    const body = payload(await call("dob_building", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
    expect(String(body.note)).not.toMatch(/never sent/);
  });

  // A separator-bearing Queens input generates THREE spellings
  // (houseNumberVariants("120 15") -> ["120 15", "120-15", "12015"]), so the
  // probe can stop on the SECOND and leave the third unqueried while
  // matchedVariant is true. The note used to open "The spelling you passed
  // matched" in exactly that case, contradicting the matchedVariant note joined
  // into the same string two branches above.
  it("dob_building names the spelling that stopped the probe, not the one passed", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([])) // violations "120 15": zero
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "7" }])) // "120-15" hits
      .mockResolvedValueOnce(jsonResponse([{ number: "V1" }])) // violation detail
      .mockResolvedValueOnce(jsonResponse([])) // complaints "120 15": zero
      .mockResolvedValueOnce(jsonResponse([{ status: "ACTIVE", n: "2" }])) // "120-15" hits
      .mockResolvedValueOnce(jsonResponse([{ complaint_number: "5551" }])); // complaint detail
    const body = payload(await call("dob_building", { house_number: "120 15", street: "Queens Blvd", borough: "Queens" }));
    const note = String(body.note);

    // "12015" is the third variant and was never sent.
    expect(whereOf(0)).toContain("upper(house_number)='120 15'");
    expect(whereOf(1)).toContain("upper(house_number)='120-15'");
    expect(note).toMatch(/violations stopped at "120-15", leaving 12015/);
    expect(note).toMatch(/complaints stopped at "120-15", leaving 12015/);
    // The two halves of the note must not contradict each other.
    expect(note).toMatch(/No DOB violations under "120 15"/);
    expect(note).not.toMatch(/spelling you passed matched/);
  });

  it("building_311 stops at the literal spelling when it already matches", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ status: "CLOSED", n: "3" }]))
      .mockResolvedValueOnce(jsonResponse([]));
    const body = payload(await call("building_311", { address: "10736 Queens Boulevard", borough: "Queens" }));
    // Summary + detail only: no second spelling is probed once the first hits.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // ...and stopping there is exactly why it has to say so. Neither of the
    // other notes fires here: matchedVariant needs the literal to have FAILED
    // and the zero note needs a zero.
    expect(String(body.note)).toContain('The probe stopped at "10736 Queens Boulevard"');
    expect(String(body.note)).toContain("NOT queried: 107-36 Queens Boulevard");
  });

  // A one-variant address has nothing unqueried, so the note must stay silent
  // rather than name an empty list.
  it("building_311 says nothing about unqueried spellings when there are none", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ status: "CLOSED", n: "3" }]))
      .mockResolvedValueOnce(jsonResponse([]));
    const body = payload(await call("building_311", { address: "1520 Sedgwick Avenue", borough: "Bronx" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(body.note ?? "")).not.toContain("NOT queried");
  });

  // Outside Queens only ONE spelling is generated, so the zero note is the
  // caller's whole rescue. 311 holds hyphenated addresses in the other
  // boroughs too (live 2026-09-14: 2,253 Bronx, 725 Manhattan, 205 Brooklyn),
  // so a note that omits the hyphenated retry leaves them with no next move.
  it("building_311 zero outside Queens says only one spelling was tried, and names the retry", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_311", { address: "12015 Grand Concourse", borough: "Bronx" }));

    expect(body.summary.total_matching).toBe(0);
    // One count probe, no detail call and no second spelling.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(body.note)).toContain('Only "12015 Grand Concourse" was tried');
    expect(String(body.note)).toMatch(/Queens addresses only/);
    expect(String(body.note)).toMatch(/hyphenated house number/);
  });

  it("building_311 zero in Queens lists the spellings it actually tried", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_311", { address: "12015 Queens Boulevard", borough: "Queens" }));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(body.note)).toContain("Tried address spellings: 12015 Queens Boulevard, 120-15 Queens Boulevard");
    expect(String(body.note)).not.toContain("was tried:");
  });

  // The standing DOB note used to assert that every spelling variant is
  // probed before a zero is reported, which is only true inside Queens.
  it("dob_building does not claim a spelling probe it did not run", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("dob_building", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(String(body.note)).not.toMatch(/every spelling variant is probed/);
    expect(String(body.note)).toMatch(/Queens addresses only/);
  });

  // A zero in the wrong borough is the commonest wrong-input zero and the
  // easiest to rescue: HPD registrations carry every registered building with
  // its borough, so one grouped query over the OTHER four boroughs says where
  // the address actually is. Found live 2026-09-20 through mcp-chat: a local
  // model asked about "1520 Sedgwick" with no borough, guessed BROOKLYN, got a
  // correct zero, and reported "no match" — the building is in the BRONX and
  // nothing in the answer could have said so.
  it("RED LEG: a zero in the wrong borough names the borough(s) where the address IS registered", async () => {
    fetchMock.mockImplementation(async (url: URL) => {
      const where = url.searchParams.get("$where") ?? "";
      // the city-wide registration probe includes the searched borough too
      if (url.pathname.includes("tesw-yqqr") && url.searchParams.get("$group") === "boro") {
        return jsonResponse([{ boro: "BRONX", n: "1" }]);
      }
      return jsonResponse([]);
    });
    const body = payload(await call("building_violations", { house_number: "1520", street: "Sedgwick", borough: "Brooklyn" }));
    expect(body.summary.total_matching).toBe(0);
    expect(body.query.borough).toBe("BROOKLYN");
    expect(String(body.note)).toMatch(/registered with HPD in BRONX, not BROOKLYN/);
    expect(String(body.note)).toMatch(/re-run with borough "BRONX"/);
    expect(body.found_in_other_boroughs).toEqual(["BRONX"]);
  });

  it.each(["building_violations", "building_complaints"])(
    "%s does not redirect a filtered zero away from a registered building", async (name) => {
      fetchMock.mockImplementation(async (url: URL) => {
        if (url.pathname.includes("tesw-yqqr")) {
          const rows = [{ boro: "BRONX", n: "1" }, { boro: "BROOKLYN", n: "1" }];
          // Honour the old exclusion so this reproduces the actual blind spot.
          const excluded = /boro\s*!=\s*'([^']+)'/.exec(url.searchParams.get("$where") ?? "")?.[1];
          return jsonResponse(rows.filter((r) => r.boro !== excluded));
        }
        return jsonResponse([]);
      });
      const body = payload(await call(name, {
        house_number: "1", street: "Main", borough: "Bronx", open_only: true, since: "2026-01-01",
      }));
      expect(body.summary.total_matching).toBe(0);
      expect(body.note).toMatch(/registered with HPD in BRONX/);
      expect(body.note).toMatch(/filters/);
      expect(body.note).not.toMatch(/borough is almost certainly wrong|not registered.*any borough/);
      expect(body.elsewhere).toBeUndefined();
      const dataCalls = fetchMock.mock.calls.map((c) => c[0] as URL)
        .filter((u) => !u.pathname.includes("tesw-yqqr"));
      expect(dataCalls).toHaveLength(1);
    },
  );

  // The note alone was measured NOT to be enough for a small local model: told
  // "registered in BRONX, not BROOKLYN", it narrated the Brooklyn zero as the
  // Bronx answer, twice, under two prompt wordings (2026-09-20). A redirect is
  // an instruction; a number is an answer. So when exactly ONE other borough
  // holds the address, the tool also runs its own summary there — same filters
  // the caller gave — and returns it inline as `elsewhere`.
  it("RED LEG: with one other borough, the response carries that borough's summary under the caller's own filters", async () => {
    fetchMock.mockImplementation(async (url: URL) => {
      const where = url.searchParams.get("$where") ?? "";
      if (url.pathname.includes("tesw-yqqr") && url.searchParams.get("$group") === "boro") return jsonResponse([{ boro: "BRONX", n: "1" }]);
      if (url.pathname.includes("wvxf-dwi5") && /boro='BRONX'/.test(where)) {
        // the redirected summary must carry the caller's open_only filter
        expect(where).toMatch(/violationstatus/);
        return jsonResponse([{ class: "A", n: "16" }, { class: "B", n: "35" }, { class: "C", n: "72" }]);
      }
      return jsonResponse([]);
    });
    const body = payload(await call("building_violations", { house_number: "1520", street: "Sedgwick", borough: "Brooklyn", open_only: true }));
    expect(body.summary.total_matching).toBe(0);
    expect(body.elsewhere).toEqual({ borough: "BRONX", summary: { total_matching: 123, by_class: { A: 16, B: 35, C: 72 } } });
    expect(String(body.note)).toMatch(/BRONX has 123 matching violations? \(16 A \/ 35 B \/ 72 C\)/);
  });

  it("with two other boroughs, no summary is fetched inline — the caller must choose", async () => {
    fetchMock.mockImplementation(async (url: URL) => {
      const where = url.searchParams.get("$where") ?? "";
      if (url.pathname.includes("tesw-yqqr") && url.searchParams.get("$group") === "boro") return jsonResponse([{ boro: "BRONX", n: "1" }, { boro: "QUEENS", n: "2" }]);
      return jsonResponse([]);
    });
    const body = payload(await call("building_violations", { house_number: "1", street: "Main", borough: "Brooklyn" }));
    expect(body.found_in_other_boroughs).toEqual(["BRONX", "QUEENS"]);
    expect(body.elsewhere).toBeUndefined();
    const summaries = fetchMock.mock.calls.map((c) => c[0] as URL).filter((u) => u.pathname.includes("wvxf-dwi5"));
    expect(summaries.every((u) => /boro='BROOKLYN'/.test(u.searchParams.get("$where") ?? ""))).toBe(true);
  });

  it("a zero that is nowhere in the city says so, and the probe ran", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_violations", { house_number: "99999", street: "Nowhere Street", borough: "Queens" }));
    expect(body.found_in_other_boroughs).toEqual([]);
    expect(String(body.note)).toMatch(/not registered with HPD in any borough/);
    const probes = fetchMock.mock.calls.map((c) => c[0] as URL).filter((u) => u.pathname.includes("tesw-yqqr"));
    expect(probes.length).toBe(1);
    expect(probes[0].searchParams.get("$where")).not.toMatch(/boro\s*!=/);
  });

  it("building_violations reports zero when no variant matches", async () => {
    // Both the literal and the hyphenated variant return empty.
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_violations", { house_number: "99999", street: "Nowhere Street", borough: "Queens" }));
    expect(body.summary.total_matching).toBe(0);
    expect(body.returned).toBe(0);
    // Two summary probes ("99999" then "999-99"), then ONE cross-borough
    // registrations probe; no detail call on a true zero.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // Echoes what the user searched (no phantom correction).
    expect(body.query.house_number).toBe("99999");
    expect(body.query.house_number_searched).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// building_complaints
// ---------------------------------------------------------------------------

describe("building_complaints", () => {
  it("RED LEG: a page of problems says it is a page — default 25, note names the total", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(COMPLAINT_SUMMARY)); // 128 total
    fetchMock.mockResolvedValueOnce(jsonResponse(Array.from({ length: 25 }, () => COMPLAINT_ROW)));
    const body = payload(await call("building_complaints", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
    expect(urlOf(1).searchParams.get("$limit")).toBe("25");
    expect(body.returned).toBe(25);
    expect(String(body.note)).toMatch(/25 newest of 128 matching complaint problems/);
    expect(String(body.note)).toMatch(/summary counts all 128/);
  });

  it("returns an open/closed summary plus normalized problems", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(COMPLAINT_SUMMARY));
    fetchMock.mockResolvedValueOnce(jsonResponse([COMPLAINT_ROW]));
    const body = payload(await call("building_complaints", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.summary.total_matching).toBe(128);
    expect(body.summary.by_status).toEqual({ CLOSE: 120, OPEN: 8 });
    const c = body.results[0];
    expect(c.complaint_id).toBe("14863019");
    expect(c.major_category).toBe("HEAT/HOT WATER");
    expect(c.complaint_status).toBe("OPEN");
    // Complaints dataset uses house_number / street_name / borough columns.
    const w = whereOf(1);
    expect(w).toContain("upper(house_number)='1520'");
    expect(w).toContain("borough='BRONX'");
    expect(w).toContain("upper(street_name) like '%SEDGWICK AVENUE%'");
  });

  it("adds the open filter when open_only is set", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    await call("building_complaints", { house_number: "1520", street: "Sedgwick", borough: "Bronx", open_only: true });
    expect(whereOf(0)).toContain("upper(complaint_status)='OPEN'");
  });
});

// ---------------------------------------------------------------------------
// who_owns
// ---------------------------------------------------------------------------

describe("who_owns", () => {
  it("joins registration to contacts and groups them by type", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])); // registrations
    fetchMock.mockResolvedValueOnce(jsonResponse(CONTACT_ROWS)); // contacts
    const body = payload(await call("who_owns", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.found).toBe(true);
    expect(body.registrations[0].registration_id).toBe("221729");
    expect(body.registrations[0].building_address).toBe("1520 SEDGWICK AVENUE");
    expect(body.contacts).toHaveLength(3);
    expect(Object.keys(body.contacts_by_type).sort()).toEqual(["Agent", "CorporateOwner", "SiteManager"]);
    expect(body.contacts_by_type.CorporateOwner[0].organization).toBe("WFHA 1520 SEDGWICK LP");
    expect(body.contacts_by_type.Agent[0].person_name).toBe("DANA REYES");
    expect(body.contacts_by_type.CorporateOwner[0].business_address).toBe("43-55 11TH STREET, LIC NY 11101");

    // Contacts fetched via IN() on the numeric registrationid.
    expect(whereOf(1)).toBe("registrationid in (221729)");
  });

  // HPD repeats every registration contact once per building the registration
  // covers. Live 2026-09-14: registrationid 10391 is 435 contact rows that
  // reduce to 5 identities, each appearing 87 times; registrationid 911741 is
  // 8,688 rows and 6 identities.
  describe("contacts repeated once per building", () => {
    // Real identity shapes: MICHAEL MALEK is on file TWICE, as Agent at one
    // business address and as Officer at another. Dedup on the name alone would
    // merge two genuinely distinct records.
    const IDENTITIES = [
      { type: "CorporateOwner", corporationname: "2862 HYLAN BOULEVARD CO LLC", businesshousenumber: "170", businessstreetname: "E SUNRISE HWY" },
      { type: "Agent", corporationname: "2862 HYLAN BOULEVARD CO LLC", firstname: "MICHAEL", lastname: "MALEK", businesshousenumber: "1497", businessstreetname: "CONEY ISLAND AVENUE" },
      { type: "Officer", firstname: "MICHAEL", lastname: "MALEK", businesshousenumber: "170", businessstreetname: "E SUNRISE HWY" },
      { type: "HeadOfficer", firstname: "DAVID", lastname: "MALEK", businesshousenumber: "170", businessstreetname: "E SUNRISE HWY" },
      { type: "SiteManager", firstname: "KEVIN", lastname: "DZAFERI" },
    ];
    // What the server returns for the grouped query: one row per identity,
    // carrying the 87 filings it stands for. 435 raw rows cannot be the
    // response shape — the query carries $limit 200 — so the raw path is
    // exercised separately, under the cap, below.
    const GROUPED_435 = IDENTITIES.map((id, i) => ({
      registrationcontactid: String(1039100 + i),
      registrationid: "10391",
      ...id,
      n: "87",
    }));
    /** `buildings` raw (ungrouped) rows per identity, the client-side path. */
    const raw = (buildings: number) =>
      Array.from({ length: buildings }, () =>
        IDENTITIES.map((id, i) => ({ registrationcontactid: String(1039100 + i), registrationid: "10391", ...id })),
      ).flat();

    it("reduces 435 filings to 5 distinct contacts and keeps the filing count", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
      fetchMock.mockResolvedValueOnce(jsonResponse(GROUPED_435));
      const body = payload(await call("who_owns", { house_number: "2862", street: "Hylan Boulevard", borough: "Staten Island" }));

      expect(body.contacts).toHaveLength(5);
      expect(body.summary).toEqual({ contact_filings: 435, distinct_contacts: 5 });
      // One entry per type, not 87.
      expect(Object.keys(body.contacts_by_type).sort()).toEqual(["Agent", "CorporateOwner", "HeadOfficer", "Officer", "SiteManager"]);
      for (const t of Object.keys(body.contacts_by_type)) expect(body.contacts_by_type[t]).toHaveLength(1);
      // Each surviving contact reports how many filings it stood for.
      expect(body.contacts.every((c: any) => c.filings === 87)).toBe(true);
      // The two MICHAEL MALEK records are kept apart by the full tuple.
      const maleks = body.contacts.filter((c: any) => c.person_name === "MICHAEL MALEK");
      expect(maleks.map((c: any) => c.type).sort()).toEqual(["Agent", "Officer"]);
      expect(new Set(maleks.map((c: any) => c.business_address)).size).toBe(2);
      expect(body.note).toMatch(/435 filing/);
    });

    // The same reduction with no `n` on the rows: each row is one filing.
    it("dedupes raw, ungrouped rows too, counting each as one filing", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
      fetchMock.mockResolvedValueOnce(jsonResponse(raw(30))); // 150 rows, under the cap
      const body = payload(await call("who_owns", { house_number: "2862", street: "Hylan Boulevard", borough: "Staten Island" }));

      expect(body.contacts).toHaveLength(5);
      expect(body.summary).toEqual({ contact_filings: 150, distinct_contacts: 5 });
      expect(body.contacts.every((c: any) => c.filings === 30)).toBe(true);
    });

    it("asks the server for the distinct set, ordered, rather than a bare capped page", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
      fetchMock.mockResolvedValueOnce(jsonResponse(GROUPED_435));
      await call("who_owns", { house_number: "2862", street: "Hylan Boulevard", borough: "Staten Island" });

      const p = urlOf(1).searchParams;
      expect(p.get("$group")).toContain("corporationname");
      expect(p.get("$group")).toContain("businesszip"); // the FULL tuple, not name alone
      expect(p.get("$select")).toContain("count(1) as n"); // raw filing count survives the group
      expect(p.get("$order")).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2); // under the cap the page IS the whole set
    });

    // The grouped page stops at CONTACT_IDENTITY_CAP identities, so summing it
    // past the cap publishes a partial total under an unqualified name — the
    // same shape as evictions_executed one function away.
    it("takes the filing count from its own aggregate once the cap is reached", async () => {
      const many = Array.from({ length: 200 }, (_, i) => ({
        registrationid: "10391",
        type: "Officer",
        firstname: "PERSON",
        lastname: String(i),
        n: "3",
      }));
      fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
      fetchMock.mockResolvedValueOnce(jsonResponse(many));
      fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "9000" }])); // the real filing total
      const body = payload(await call("who_owns", { house_number: "2862", street: "Hylan Boulevard", borough: "Staten Island" }));

      expect(body.contacts).toHaveLength(200);
      expect(body.summary.contact_filings).toBe(9000); // NOT 600, the capped page's sum
      expect(body.note).toMatch(/first 200 distinct contacts|more on file/i);
      // The distinct count IS capped, so the prose reduction is a floor.
      expect(body.note).toMatch(/at least 200 distinct contact/);
      // Same ids, no group: the total describes the same registration set.
      const p = urlOf(2).searchParams;
      expect(p.get("$select")).toBe("count(1) as n");
      expect(p.get("$group")).toBeNull();
      expect(p.get("$where")).toBe(urlOf(1).searchParams.get("$where"));
    });
  });

  it("returns found:false and skips the contacts call when no registration matches", async () => {
    // Queens "9999" probes the literal then the hyphenated "99-99"; both empty,
    // so no contacts call follows (2 registration probes, 0 contact fetches).
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("who_owns", { house_number: "9999", street: "Nowhere", borough: "Queens" }));
    expect(body.found).toBe(false);
    expect(body.contacts).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// landlord_portfolio (reverse who_owns: name -> contacts -> registrations)
// ---------------------------------------------------------------------------

describe("landlord_portfolio", () => {
  it("contactNameWhere ORs corporation, first, last, and full-name clauses (unit)", () => {
    expect(__test.contactNameWhere("O'Brien")).toBe(
      "(upper(corporationname) like '%O''BRIEN%'" +
        " OR upper(firstname) like '%O''BRIEN%'" +
        " OR upper(lastname) like '%O''BRIEN%'" +
        " OR upper(firstname || ' ' || lastname) like '%O''BRIEN%')",
    );
  });

  it("resolves a corporation name to every building it is registered under", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2" }])); // contact count
    fetchMock.mockResolvedValueOnce(jsonResponse(PORTFOLIO_CONTACT_MATCHES)); // contact scan
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW, PORTFOLIO_REGISTRATION_ROW_2])); // registrations
    const body = payload(await call("landlord_portfolio", { name: "WFHA 1520 Sedgwick" }));

    // Count and scan share the same name clause; the scan is capped + ordered.
    const w = whereOf(0);
    expect(urlOf(0).pathname).toContain("feu5-w2e2.json");
    expect(urlOf(0).searchParams.get("$select")).toBe("count(1) as n");
    expect(w).toContain("upper(corporationname) like '%WFHA 1520 SEDGWICK%'");
    expect(w).toContain("upper(firstname || ' ' || lastname) like '%WFHA 1520 SEDGWICK%'");
    expect(whereOf(1)).toBe(w);
    expect(urlOf(1).searchParams.get("$limit")).toBe("1000");
    expect(urlOf(1).searchParams.get("$order")).toBe("registrationid");
    // Registrations resolved by IN() on the deduped numeric ids.
    expect(urlOf(2).pathname).toContain("tesw-yqqr.json");
    expect(whereOf(2)).toBe("registrationid in (221729,330001)");

    expect(body.found).toBe(true);
    expect(body.summary).toEqual({ contact_matches: 2, distinct_registrations: 2, buildings_found: 2 });
    expect(body.returned).toBe(2);
    // Sorted for reading: borough, then address (BRONX before QUEENS).
    expect(body.buildings[0].building_address).toBe("1520 SEDGWICK AVENUE");
    expect(body.buildings[0].borough).toBe("BRONX");
    expect(body.buildings[1].building_address).toBe("120-15 EXAMPLE STREET");
    // Each building lists the contact(s) that matched.
    expect(body.buildings[0].matched_contacts).toEqual([
      { type: "CorporateOwner", organization: "WFHA 1520 SEDGWICK LP", person_name: null },
    ]);
  });

  it("matches a full person name via the first/last concatenation", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "1" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse([CONTACT_ROWS[1]])); // Agent DANA REYES @ 221729
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
    const body = payload(await call("landlord_portfolio", { name: "Dana Reyes" }));
    expect(whereOf(0)).toContain("upper(firstname || ' ' || lastname) like '%DANA REYES%'");
    expect(body.found).toBe(true);
    expect(body.buildings[0].matched_contacts[0].person_name).toBe("DANA REYES");
    expect(body.buildings[0].matched_contacts[0].type).toBe("Agent");
  });

  it("dedupes multiple matching contacts on one registration into one building", async () => {
    const officerRow = {
      registrationcontactid: "22172999",
      registrationid: "221729",
      type: "Officer",
      corporationname: "WFHA 1520 SEDGWICK LP",
      firstname: "MARCO",
      lastname: "OKONJO",
    };
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse([PORTFOLIO_CONTACT_MATCHES[0], officerRow]));
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]));
    const body = payload(await call("landlord_portfolio", { name: "WFHA" }));
    // One building, its id queried once, with both matching roles listed.
    expect(whereOf(2)).toBe("registrationid in (221729)");
    expect(body.summary).toEqual({ contact_matches: 2, distinct_registrations: 1, buildings_found: 1 });
    expect(body.buildings).toHaveLength(1);
    expect(body.buildings[0].matched_contacts).toHaveLength(2);
  });

  it("escapes LIKE wildcards in the name (no silent match-widening)", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "0" }]));
    const body = payload(await call("landlord_portfolio", { name: "100%_MGMT" }));
    expect(whereOf(0)).toContain("upper(corporationname) like '%100\\%\\_MGMT%'");
    expect(body.found).toBe(false);
  });

  it("returns guidance on an empty result instead of a bare zero", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "0" }]));
    const body = payload(await call("landlord_portfolio", { name: "ZZZ NO SUCH OWNER" }));
    expect(body.found).toBe(false);
    expect(body.buildings).toEqual([]);
    expect(body.note).toMatch(/UPPERCASE/);
    expect(body.note).toMatch(/who_owns/);
    // The count probe is the only call; no scan or registration fetch on zero.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("applies the borough filter to the registration lookup and reports the city-wide count", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(PORTFOLIO_CONTACT_MATCHES));
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])); // only the Bronx building
    const body = payload(await call("landlord_portfolio", { name: "WFHA 1520 Sedgwick", borough: "bx" }));
    const w = whereOf(2);
    expect(w).toContain("registrationid in (221729,330001)");
    expect(w).toContain("boro='BRONX'");
    expect(body.query.borough).toBe("BRONX");
    expect(body.summary).toEqual({ contact_matches: 2, distinct_registrations: 2, buildings_found: 1 });
    expect(body.note).toMatch(/city-wide; 1 in BRONX/);
  });

  it("notes when the borough filter empties the portfolio", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(PORTFOLIO_CONTACT_MATCHES));
    fetchMock.mockResolvedValueOnce(jsonResponse([])); // nothing in Staten Island
    const body = payload(await call("landlord_portfolio", { name: "WFHA 1520 Sedgwick", borough: "SI" }));
    expect(body.found).toBe(false);
    expect(body.summary.distinct_registrations).toBe(2);
    expect(body.note).toMatch(/STATEN ISLAND/);
    expect(body.note).toMatch(/[Dd]rop the borough filter/);
  });

  it("reports Showing N of M when the page is capped", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(PORTFOLIO_CONTACT_MATCHES));
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW, PORTFOLIO_REGISTRATION_ROW_2]));
    const body = payload(await call("landlord_portfolio", { name: "WFHA 1520 Sedgwick", limit: 1 }));
    expect(body.summary.buildings_found).toBe(2);
    expect(body.returned).toBe(1);
    expect(body.buildings).toHaveLength(1);
    expect(body.note).toMatch(/Showing 1 of 2/);
  });

  it("notes when the contact scan was capped (more matches than scanned)", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "1500" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(PORTFOLIO_CONTACT_MATCHES)); // page smaller than total
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW, PORTFOLIO_REGISTRATION_ROW_2]));
    const body = payload(await call("landlord_portfolio", { name: "MANAGEMENT" }));
    expect(body.summary.contact_matches).toBe(1500);
    expect(body.note).toMatch(/1500 contact/);
    expect(body.note).toMatch(/scanned/i);
    expect(body.note).toMatch(/incomplete|more specific/i);
  });

  it("chunks large registration-id sets into multiple IN() queries", async () => {
    const manyContacts = Array.from({ length: 150 }, (_, i) => ({
      registrationcontactid: String(90000000 + i),
      registrationid: String(400000 + i),
      type: "CorporateOwner",
      corporationname: "MEGA HOLDINGS LLC",
    }));
    fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "150" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(manyContacts));
    fetchMock.mockResolvedValueOnce(jsonResponse([])); // chunk 1: ids 400000..400099, none current
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ ...PORTFOLIO_REGISTRATION_ROW_2, registrationid: "400100" }]), // chunk 2 hit
    );
    const body = payload(await call("landlord_portfolio", { name: "Mega Holdings" }));

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const ids1 = whereOf(2).match(/registrationid in \(([^)]+)\)/)?.[1]?.split(",") ?? [];
    const ids2 = whereOf(3).match(/registrationid in \(([^)]+)\)/)?.[1]?.split(",") ?? [];
    expect(ids1).toHaveLength(100);
    expect(ids2).toHaveLength(50);
    expect(ids1[0]).toBe("400000");
    expect(ids2[0]).toBe("400100");
    expect(body.summary).toEqual({ contact_matches: 150, distinct_registrations: 150, buildings_found: 1 });
    expect(body.buildings[0].registration_id).toBe("400100");
  });

  it("requires a name (error, no network)", async () => {
    const res: any = await call("landlord_portfolio", {});
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/name is required/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // One registrationid can cover a whole multi-building portfolio. Live
  // 2026-09-14: "2862 HYLAN BOULEVARD CO LLC" is 174 contact rows, exactly one
  // registrationid (10391), and 87 buildings under it.
  describe("a registration id covering many buildings", () => {
    const portfolioRows = Array.from({ length: 87 }, (_, i) => ({
      ...REGISTRATION_ROW,
      registrationid: "10391",
      buildingid: String(758049 + i),
      housenumber: String(100 + i),
      streetname: "MALDEN PLACE",
      boro: "STATEN ISLAND",
    }));
    const oneContact = [
      {
        registrationcontactid: "1039101",
        registrationid: "10391",
        type: "CorporateOwner",
        corporationname: "2862 HYLAN BOULEVARD CO LLC",
      },
    ];

    it("returns every building under the id, not one per id", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "174" }]));
      fetchMock.mockResolvedValueOnce(jsonResponse(oneContact));
      fetchMock.mockImplementation(pagedRows(portfolioRows));

      const body = payload(await call("landlord_portfolio", { name: "2862 Hylan Boulevard Co LLC", limit: 100 }));
      expect(body.summary).toEqual({ contact_matches: 174, distinct_registrations: 1, buildings_found: 87 });
      expect(body.returned).toBe(87);
      // The id resolved, so nothing may be blamed on a superseded filing.
      expect(body.note).not.toMatch(/superseded/);
    });

    it("pages the chunk rather than capping it at the chunk's id count", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "174" }]));
      fetchMock.mockResolvedValueOnce(jsonResponse(oneContact));
      fetchMock.mockImplementation(pagedRows(portfolioRows));
      await call("landlord_portfolio", { name: "2862 Hylan Boulevard Co LLC" });

      const p = urlOf(2).searchParams;
      expect(p.get("$limit")).toBe("500"); // NOT "1", the chunk's id count
      expect(p.get("$order")).toBe("registrationid,buildingid"); // $offset paging needs a total order
      expect(p.get("$offset")).toBeNull(); // first page carries no offset
    });

    it("keeps paging past a full page", async () => {
      const many = Array.from({ length: 600 }, (_, i) => ({ ...portfolioRows[0], buildingid: String(900000 + i) }));
      fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "600" }]));
      fetchMock.mockResolvedValueOnce(jsonResponse(oneContact));
      fetchMock.mockImplementation(pagedRows(many));
      const body = payload(await call("landlord_portfolio", { name: "Mega", limit: 1 }));

      expect(body.summary.buildings_found).toBe(600);
      expect(urlOf(3).searchParams.get("$offset")).toBe("500");
      expect(fetchMock).toHaveBeenCalledTimes(4); // count, scan, page 1, page 2 (short)
    });

    it("says so out loud when the resolution ceiling truncates the portfolio", async () => {
      const huge = Array.from({ length: 2600 }, (_, i) => ({ ...portfolioRows[0], buildingid: String(900000 + i) }));
      fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "2600" }]));
      fetchMock.mockResolvedValueOnce(jsonResponse(oneContact));
      fetchMock.mockImplementation(pagedRows(huge));
      const body = payload(await call("landlord_portfolio", { name: "Mega", limit: 1 }));

      expect(body.summary.buildings_found).toBe(2000); // MAX_RESULTS * 4
      expect(body.note).toMatch(/ceiling|larger than the count/i);
      expect(body.note).not.toMatch(/superseded/); // an unread chunk is not a superseded filing
    });

    // The ceiling is checked after each page, so crossing it on a SHORT page is
    // a different shape from crossing it on a full one, and it can only happen
    // on a chunk after the first (a chunk starting at offset 0 reaches the
    // ceiling on a full page). Both directions are pinned below: truncation is
    // "ids left unread", not "count above the ceiling".
    describe("crossing the resolution ceiling on a chunk's short final page", () => {
      /** Registration rows per IN() chunk, honouring $limit/$offset the way
       *  SODA pages, so a multi-chunk portfolio can be driven end to end. */
      function pagedChunks(rowsById: Map<string, unknown[]>) {
        return async (url: URL) => {
          const ids = (url.searchParams.get("$where") ?? "").match(/registrationid in \(([^)]*)\)/);
          const rows = (ids ? ids[1].split(",") : []).flatMap((id) => rowsById.get(id.trim()) ?? []);
          const limit = Number(url.searchParams.get("$limit") ?? rows.length);
          const offset = Number(url.searchParams.get("$offset") ?? 0);
          return jsonResponse(rows.slice(offset, offset + limit));
        };
      }
      /** `count` buildings spread over `ids`, the first id carrying the excess. */
      function spread(ids: string[], count: number, rowsById: Map<string, unknown[]>) {
        for (const [n, id] of ids.entries()) {
          const own = n === 0 ? count - (ids.length - 1) : 1;
          rowsById.set(
            id,
            Array.from({ length: own }, (_, i) => ({
              ...portfolioRows[0],
              registrationid: id,
              buildingid: `${id}${String(i).padStart(4, "0")}`,
            })),
          );
        }
      }
      function contactsFor(ids: string[]) {
        return ids.map((id) => ({ ...oneContact[0], registrationcontactid: `${id}01`, registrationid: id }));
      }

      // PORTFOLIO_ID_CHUNK is 100, the page is 500, the ceiling 2000. Chunk 1
      // pages 500/500/500/300 to 1,800; chunk 2 is one short page of 250, which
      // takes the running total to 2,050 on the LAST chunk — nothing is left
      // unread, so there is nothing to warn about.
      it("does not claim truncation when the last chunk simply ran past it", async () => {
        const ids = Array.from({ length: 150 }, (_, i) => String(500000 + i));
        const rowsById = new Map<string, unknown[]>();
        spread(ids.slice(0, 100), 1800, rowsById);
        spread(ids.slice(100), 250, rowsById);
        fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "150" }]));
        fetchMock.mockResolvedValueOnce(jsonResponse(contactsFor(ids)));
        fetchMock.mockImplementation(pagedChunks(rowsById));

        const body = payload(await call("landlord_portfolio", { name: "Mega", limit: 1 }));
        expect(body.summary).toMatchObject({ distinct_registrations: 150, buildings_found: 2050 });
        expect(body.note).not.toMatch(/ceiling|larger than the count/i);
        // Every id resolved, so nothing may be blamed on a superseded filing.
        expect(body.note).not.toMatch(/superseded/);
        expect(fetchMock).toHaveBeenCalledTimes(7); // count, scan, 4 pages, 1 page
      });

      // Same crossing, but a third chunk is still unread behind it. That IS
      // truncation, and it has to be said out loud on the page that crosses —
      // not left to the next chunk's turn, which never comes for the last one.
      it("reports truncation when a chunk is left unread behind the crossing", async () => {
        const ids = Array.from({ length: 250 }, (_, i) => String(600000 + i));
        const rowsById = new Map<string, unknown[]>();
        spread(ids.slice(0, 100), 1800, rowsById);
        spread(ids.slice(100, 200), 250, rowsById);
        spread(ids.slice(200), 400, rowsById); // never read
        fetchMock.mockResolvedValueOnce(jsonResponse([{ n: "250" }]));
        fetchMock.mockResolvedValueOnce(jsonResponse(contactsFor(ids)));
        fetchMock.mockImplementation(pagedChunks(rowsById));

        const body = payload(await call("landlord_portfolio", { name: "Mega", limit: 1 }));
        expect(body.summary.buildings_found).toBe(2050);
        expect(body.note).toMatch(/ceiling|larger than the count/i);
        expect(body.note).not.toMatch(/superseded/); // the unread chunk is not a superseded filing
        expect(fetchMock).toHaveBeenCalledTimes(7); // the third chunk is never requested
      });
    });
  });
});

// ---------------------------------------------------------------------------
// landlord_litigation
// ---------------------------------------------------------------------------

describe("landlord_litigation", () => {
  it("searches by respondent name and normalizes penalty / harassment fields", async () => {
    // Two queries: a server-side $group summary, then the detail page.
    fetchMock.mockResolvedValueOnce(jsonResponse([{ casestatus: "CLOSED", n: "1" }, { casestatus: "OPEN", n: "1" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(LITIGATION_ROWS));
    const body = payload(await call("landlord_litigation", { respondent: "realty llc" }));
    expect(whereOf(0)).toContain("upper(respondent) like '%REALTY LLC%'");
    expect(body.returned).toBe(2);
    expect(body.summary.by_status).toEqual({ CLOSED: 1, OPEN: 1 });
    const withFinding = body.results.find((r: any) => r.finding_of_harassment === "Yes");
    expect(withFinding.penalty).toBe("1000");
    expect(withFinding.respondent).toBe("2084 CRESTON AVENUE REALTY LLC");
  });

  // The by-status summary must be a server-side $group over ALL matches,
  // not a tally of the returned page (which is capped at `limit`).
  it("summarizes case status server-side over all matches, not just the returned page", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ casestatus: "CLOSED", n: "200" }, { casestatus: "OPEN", n: "50" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse(LITIGATION_ROWS)); // only 2 rows on the page
    const body = payload(await call("landlord_litigation", { respondent: "realty", limit: 2 }));
    // The summary query uses $group + count(1), like building_violations.
    expect(urlOf(0).searchParams.get("$group")).toBe("casestatus");
    expect(urlOf(0).searchParams.get("$select")).toContain("count(1)");
    // Counts reflect all 250 matches even though only 2 rows were returned.
    expect(body.summary.total_matching).toBe(250);
    expect(body.summary.by_status).toEqual({ CLOSED: 200, OPEN: 50 });
    expect(body.returned).toBe(2);
  });

  it("searches by building using the numeric boroid", async () => {
    // Summary $group (which also probes house-number variants) then detail.
    fetchMock.mockResolvedValueOnce(jsonResponse([{ casestatus: "CLOSED", n: "1" }]));
    fetchMock.mockResolvedValueOnce(jsonResponse([LITIGATION_ROWS[0]]));
    const body = payload(await call("landlord_litigation", { house_number: "1694", street: "Walton Avenue", borough: "Bronx" }));
    const w = whereOf(0);
    expect(w).toContain("upper(housenumber)='1694'");
    expect(w).toContain("boroid=2");
    expect(w).toContain("upper(streetname) like '%WALTON AVENUE%'");
    expect(body.results[0].litigation_id).toBe("75707");
  });

  it("requires a building or a respondent (error, no network)", async () => {
    const res: any = await call("landlord_litigation", {});
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/building.*or.*respondent/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a partial building lookup (house number without street)", async () => {
    const res: any = await call("landlord_litigation", { house_number: "1694", borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/house_number, street, and borough/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// eviction_lookup
// ---------------------------------------------------------------------------

describe("eviction_lookup", () => {
  it("looks up by exact court index number", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    const body = payload(await call("eviction_lookup", { court_index_number: "123456/24" }));
    expect(whereOf(0)).toBe("court_index_number='123456/24'");
    const e = body.results[0];
    expect(e.court_index_number).toBe("123456/24");
    expect(e.marshal_name).toBe("Jordan Marshal");
    expect(e.residential_or_commercial).toBe("Residential");
    expect(body.note).toMatch(/Marshal-executed evictions only/i);
  });

  it("expands the borough filter to all eviction aliases", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { borough: "Brooklyn", limit: 5 });
    expect(whereOf(0)).toContain("borough in ('BROOKLYN','KINGS')");
    expect(lastUrl().searchParams.get("$order")).toBe("executed_date DESC");
  });

  it("requires at least one selector (error, no network)", async () => {
    const res: any = await call("eviction_lookup", {});
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toMatch(/court_index_number, address, or borough/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Transport-level behavior: token header, HTTP + non-JSON errors, unknown tool
// ---------------------------------------------------------------------------

describe("app token + error handling", () => {
  it("omits X-App-Token by default and sends it when NYC_APP_TOKEN is set", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(lastInit().headers["X-App-Token"]).toBeUndefined();

    // Same query again, so the cache would legitimately serve it and no second
    // request would go out. The token changes Socrata's rate limit, not its
    // answers, so caching across that boundary is correct -- this test is about
    // the header, so it opts out of the cache rather than weakening it.
    clearSodaCache();
    process.env.NYC_APP_TOKEN = "tok_abc";
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(lastInit().headers["X-App-Token"]).toBe("tok_abc");
  });

  // The .mcpb manifest injects NYC_APP_TOKEN=${user_config.app_token}, the field
  // is optional, and the MCPB spec does not say what a host passes when the user
  // leaves it blank. An unsubstituted template must not become a bad-credential
  // header on every request.
  it("treats an unsubstituted user_config template as no token", async () => {
    clearSodaCache();
    process.env.NYC_APP_TOKEN = "${user_config.app_token}";
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(lastInit().headers["X-App-Token"]).toBeUndefined();
  });

  it("identifies itself to NYC Open Data with a descriptive User-Agent", async () => {
    // Socrata is a free public service and rate-limits anonymous clients harder.
    // A missing UA is invisible to every other assertion in this file, which is
    // how the sibling wagewatch server shipped without one until 2026-07-29.
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(lastInit().headers["User-Agent"]).toMatch(/^mcp-nychousing\/\d/);
  });

  it("surfaces an HTTP 500 (with the SODA message) as isError, after exhausting retries", async () => {
    // A 5xx is retried (see withRetry), so the mock must answer every attempt.
    fetchMock.mockResolvedValue(
      textResponse(JSON.stringify({ error: true, message: "boom" }), { ok: false, status: 500 }),
    );
    const res: any = await call("eviction_lookup", { borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toContain("500");
    expect(res.content[1].text).toContain("boom");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does NOT retry a 4xx: a malformed query answers the same every time", async () => {
    fetchMock.mockResolvedValue(
      textResponse(JSON.stringify({ error: true, message: "bad SoQL" }), { ok: false, status: 400 }),
    );
    const res: any = await call("eviction_lookup", { borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 429, since that one means slow down", async () => {
    fetchMock.mockResolvedValue(
      textResponse(JSON.stringify({ error: true, message: "throttled" }), { ok: false, status: 429 }),
    );
    const res: any = await call("eviction_lookup", { borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("surfaces a non-JSON (HTML) response as isError", async () => {
    fetchMock.mockResolvedValueOnce(textResponse("<html>maintenance</html>"));
    const res: any = await call("eviction_lookup", { borough: "Bronx" });
    expect(res.isError).toBe(true);
    expect(res.content[1].text).toContain("non-JSON");
  });

  it("rejects an unknown tool with a protocol error", async () => {
    await expect(call("does_not_exist", {})).rejects.toThrow();
  });

  it("issues each request with an AbortSignal timeout", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    const init = fetchMock.mock.calls.at(-1)?.[1] as { signal?: unknown };
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

// ---------------------------------------------------------------------------
// SPEC no-implied-outcome — operator-authored 2026-07-29
// ---------------------------------------------------------------------------

describe("SPEC no-implied-outcome", () => {
  // spec: no-implied-outcome
  // Given HPD litigation records and the marshal-executed eviction dataset
  // When either is returned
  // Then the result says what the record does and does not establish, so no
  //      reader concludes a case was won, lost, or justified from a status code.
  // Operator's stated worst failure for this server: "it implies a case outcome."
  it("litigation results state that a status code is not an outcome", async () => {
    fetchMock.mockResolvedValue(jsonResponse(LITIGATION_ROWS));
    const body = payload(await call("landlord_litigation", { respondent: "realty llc" }));
    expect(body).toHaveProperty("record_scope");
    const note = String(body.record_scope).toLowerCase();
    expect(note).toContain("not");
    expect(note).toContain("outcome");
  });

  it("eviction results state that the dataset is executed-only", async () => {
    // The single most available wrong inference: no row means no eviction was
    // ever filed. It does not. This dataset begins at marshal execution.
    fetchMock.mockResolvedValue(jsonResponse([EVICTION_ROW]));
    const body = payload(await call("eviction_lookup", { borough: "MANHATTAN" }));
    expect(body).toHaveProperty("record_scope");
    expect(String(body.record_scope).toLowerCase()).toContain("marshal");
  });

  it("an empty result still carries the scope note", async () => {
    // An empty answer is where a reader is MOST likely to infer "clean record",
    // so this is the case that must never ship the note-less shape.
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("landlord_litigation", { respondent: "nobody" }));
    expect(body).toHaveProperty("record_scope");
  });
});

// ---------------------------------------------------------------------------
// 1.1.0 tools: building_profile, true_owner, dob_building, building_311
// ---------------------------------------------------------------------------

const PLUTO_ROW = {
  address: "1520 SEDGWICK AVENUE",
  bbl: "2032870050.00000000",
  block: "3287",
  lot: "50",
  ownername: "WFHA 1520 SEDGWICK LP",
  bldgclass: "D3",
  landuse: "03",
  unitsres: "120",
  unitstotal: "121",
  yearbuilt: "1968",
  numfloors: "10",
  zipcode: "10453",
};
const ACRIS_LEGAL_ROWS = [{ document_id: "2019010100001001" }, { document_id: "2015060900002001" }];
const ACRIS_MASTER_ROWS = [
  {
    document_id: "2019010100001001",
    doc_type: "DEED",
    document_date: "2018-12-20T00:00:00.000",
    recorded_datetime: "2019-01-01T00:00:00.000",
    document_amt: "12500000",
    percent_trans: "100",
  },
];
const ACRIS_PARTY_ROWS = [
  { document_id: "2019010100001001", party_type: "1", name: "OLD OWNER LLC" },
  { document_id: "2019010100001001", party_type: "2", name: "WFHA 1520 SEDGWICK LP" },
];
const SPEC_ROW = {
  bbl: "2032870050",
  hnum_lo: "1520",
  str_name: "SEDGWICK AVENUE",
  grantee: "WFHA 1520 SEDGWICK LP",
  deed_date: "2019-01-01T00:00:00.000",
  price: "12500000",
  cap_rate: "0.01",
  borough_cap_rate: "0.05",
  block: "3287",
  lot: "50",
};

describe("true_owner", () => {
  it("chains PLUTO -> ACRIS legals -> master -> parties -> speculation and labels the roles", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([PLUTO_ROW]))
      .mockResolvedValueOnce(jsonResponse(ACRIS_LEGAL_ROWS))
      .mockResolvedValueOnce(jsonResponse(ACRIS_MASTER_ROWS))
      .mockResolvedValueOnce(jsonResponse(ACRIS_PARTY_ROWS))
      .mockResolvedValueOnce(jsonResponse([SPEC_ROW]));
    const body = payload(await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.found).toBe(true);
    expect(body.assessor_owner).toBe("WFHA 1520 SEDGWICK LP");
    // PLUTO serves bbl float-formatted (live 2026-09-14, 1520 SEDGWICK AVENUE
    // in BX comes back "2028800017.00000000"). A BBL with a decimal tail is
    // not the identifier a caseworker can paste into ACRIS or DOF.
    expect(body.lots[0].bbl).toBe("2032870050");
    // PLUTO is queried with the 2-letter borough code and a PREFIX-anchored
    // combined-address LIKE (see the anchoring block below).
    expect(urlOf(0).pathname).toContain("64uk-42ks.json");
    expect(whereOf(0)).toContain("borough='BX'");
    expect(whereOf(0)).toContain("upper(address) like '1520 SEDGWICK AVENUE%'");
    expect(whereOf(0)).not.toContain("like '%1520 SEDGWICK AVENUE%'");
    // Three published fields are read off lots[0], so the lot they describe is
    // named rather than left to be inferred from the array.
    expect(body.assessor_owner_lot_address).toBe("1520 SEDGWICK AVENUE");
    // ACRIS legals by borough/block/lot as quoted text.
    expect(urlOf(1).pathname).toContain("8h5j-fqxa.json");
    expect(whereOf(1)).toContain("borough='2'");
    expect(whereOf(1)).toContain("block='3287'");
    // The deed's parties are attached with their role semantics.
    expect(body.acris_documents).toHaveLength(1);
    expect(body.acris_documents[0].doc_type).toBe("DEED");
    expect(body.acris_documents[0].party_1).toEqual(["OLD OWNER LLC"]);
    expect(body.acris_documents[0].party_2).toEqual(["WFHA 1520 SEDGWICK LP"]);
    expect(body.speculation_watch).toHaveLength(1);
    expect(body).toHaveProperty("record_scope");
  });

  // PLUTO's address line ALWAYS begins with the house number, so a free
  // substring reads a different building's lot. Live 2026-09-15 against
  // 64uk-42ks: '%17 SEDGWICK AVENUE%' with borough='BX' returns 3817 SEDGWICK
  // AVENUE and 2817 SEDGWICK AVENUE -- nothing at house 17 -- and the tool
  // published lots[0]'s owner ("TSAI, YU-CHI") as assessor_owner and chased
  // that lot's deed. '%20 QUEENS BOULEVARD%' returns five lots (114-20, 118-20,
  // 77-20, 109-20, 104-20), none of them house 20.
  describe("address anchoring", () => {
    it("anchors the house number to the START of PLUTO's address line", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("true_owner", { house_number: "17", street: "Sedgwick Avenue", borough: "Bronx" });
      expect(whereOf(0)).toContain("upper(address) like '17 SEDGWICK AVENUE%'");
      expect(whereOf(0)).not.toContain("'%17 SEDGWICK AVENUE%'");
    });

    // PLUTO stores multi-lot frontages outside Queens as a RANGE ("29-31
    // LEONARD STREET"), where the queried house number is the high end and not
    // first on the line. A pure prefix reported found:false on a real lot whose
    // assessor owner is literally "31 LEONARD STREET, LLC" (live 2026-09-15).
    it("also matches the high end of a stored address range outside Queens", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("true_owner", { house_number: "31", street: "Leonard Street", borough: "Manhattan" });
      expect(whereOf(0)).toContain("upper(address) like '31 LEONARD STREET%'");
      expect(whereOf(0)).toContain("upper(address) like '%-31 LEONARD STREET%'");
    });

    // A hyphen in a Queens address is part of the house NUMBER (70-08), not a
    // range: an unscoped range arm would read 44-20 / 39-20 / 66-20 QUEENS
    // BOULEVARD onto house 20. Queens stays prefix-only.
    it("keeps Queens prefix-only, where a hyphen is part of the house number", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("true_owner", { house_number: "20", street: "Queens Boulevard", borough: "Queens" });
      expect(whereOf(0)).toContain("upper(address) like '20 QUEENS BOULEVARD%'");
      expect(whereOf(0)).not.toContain("'%-20 QUEENS BOULEVARD%'");
    });

    // Socrata's default ordering is unspecified and lots[0] decides
    // assessor_owner, latest_deed and speculation_watch.
    it("orders the lot page so lots[0] is not arbitrary", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" });
      expect(urlOf(0).searchParams.get("$order")).toBe("bbl");
    });

    // PLUTO stores outer-borough numbers hyphenated (live, "70-08 QUEENS
    // BOULEVARD"), so "7008 Queens Boulevard" read found:false on a real lot.
    it("probes hyphenated house-number spellings before reporting a miss", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([])) // "7008 QUEENS BOULEVARD%" -> nothing
        .mockResolvedValueOnce(jsonResponse([{ ...PLUTO_ROW, address: "70-08 QUEENS BOULEVARD" }]))
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("true_owner", { house_number: "7008", street: "Queens Boulevard", borough: "Queens" }));
      expect(body.found).toBe(true);
      expect(whereOf(0)).toContain("upper(address) like '7008 QUEENS BOULEVARD%'");
      expect(whereOf(1)).toContain("upper(address) like '70-08 QUEENS BOULEVARD%'");
      expect(body.query.house_number).toBe("70-08");
      expect(body.query.house_number_searched).toBe("7008");
      expect(String(body.note)).toContain("70-08");
    });

    it("names the spellings it tried when every one misses", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      const body = payload(await call("true_owner", { house_number: "7008", street: "Nowhere", borough: "Queens" }));
      expect(body.found).toBe(false);
      expect(String(body.note)).toContain("tried house-number spellings: 7008, 70-08");
      expect(String(body.note)).toContain("must START it");
    });
  });

  it("Staten Island skips ACRIS entirely and says why", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ ...PLUTO_ROW, bbl: "5012340001.00000000" }]))
      .mockResolvedValue(jsonResponse([]));
    const body = payload(await call("true_owner", { house_number: "100", street: "Bay Street", borough: "SI" }));
    expect(body.found).toBe(true);
    expect(String(body.acris_note)).toContain("Richmond County Clerk");
    expect(body.acris_documents).toEqual([]);
    // No ACRIS dataset may be queried for SI.
    const paths = fetchMock.mock.calls.map((c: unknown[]) => (c[0] as URL).pathname);
    expect(paths.some((p: string) => p.includes("8h5j-fqxa") || p.includes("bnx9-e6tj"))).toBe(false);
  });

  it("a miss explains the combined-address format instead of a bare empty", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("true_owner", { house_number: "1", street: "Nowhere", borough: "Bronx" }));
    expect(body.found).toBe(false);
    expect(String(body.note)).toContain("PLUTO");
  });

  // The legals dataset carries NO recorded-date column, so an unordered read
  // makes the candidate set arbitrary and latest_deed right only by luck. Live
  // 2026-09-14, Manhattan block 1301 lot 1 has 226 documents, 176 of them
  // legacy FT_* ids that sort above every modern id.
  describe("document ordering", () => {
    it("enumerates the legals rows in an explicit order", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([PLUTO_ROW]))
        .mockResolvedValueOnce(jsonResponse(ACRIS_LEGAL_ROWS))
        .mockResolvedValue(jsonResponse([]));
      await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" });
      expect(urlOf(1).searchParams.get("$order")).toBe("document_id");
    });

    it("resolves recency through recorded_datetime over every id, not a document_id sort", async () => {
      // 300 ids spans two IN() chunks; the newest deed sits in the SECOND one,
      // and its id sorts below the legacy FT_ ids in the first.
      const legals = [
        ...Array.from({ length: 250 }, (_, i) => ({ document_id: `FT_199000${1000 + i}` })),
        ...Array.from({ length: 50 }, (_, i) => ({ document_id: `20200310006${270 + i}01` })),
      ];
      fetchMock
        .mockResolvedValueOnce(jsonResponse([PLUTO_ROW]))
        .mockResolvedValueOnce(jsonResponse(legals))
        .mockResolvedValueOnce(jsonResponse([{ document_id: "FT_1990001000", doc_type: "DEED", recorded_datetime: "1990-01-02T00:00:00.000" }]))
        .mockResolvedValueOnce(jsonResponse([{ document_id: "2020031000627001", doc_type: "DEED", recorded_datetime: "2020-05-13T00:00:00.000" }]))
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

      // Both chunks were asked, each ordered by recorded_datetime.
      expect(whereOf(2)).toContain("FT_1990001000");
      expect(whereOf(3)).toContain("2020031000627001");
      expect(urlOf(2).searchParams.get("$order")).toBe("recorded_datetime DESC");
      // The merge picks the genuinely newest across both chunks.
      expect(body.acris_documents[0].document_id).toBe("2020031000627001");
      expect(body.latest_deed.document_id).toBe("2020031000627001");
    });

    it("puts the truncation caveat on latest_deed, not only in acris_note", async () => {
      // The legals are paged to the end, so the cap is reached only past five
      // full pages; one more id sits beyond it.
      const legals = Array.from({ length: 5_001 }, (_, i) => ({ document_id: `2020031000${600000 + i}` }));
      fetchMock.mockImplementation(async (url: URL) => {
        if (url.pathname.includes("64uk-42ks")) return jsonResponse([PLUTO_ROW]);
        if (url.pathname.includes("8h5j-fqxa")) return pagedRows(legals)(url);
        return jsonResponse([{ document_id: "2020031000627001", doc_type: "DEED", recorded_datetime: "2020-05-13T00:00:00.000" }]);
      });
      const body = payload(await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

      expect(String(body.acris_note)).toMatch(/at least 5000/);
      expect(String(body.acris_note)).toMatch(/NEWER/);
      expect(String(body.latest_deed.caveat)).toMatch(/cap/i);
      // The caveat describes the READ, not the document. When latest_deed is
      // picked out of acris_documents it is the same object, so a plain
      // assignment would publish a caveat field on one list row too.
      expect(body.acris_documents.some((d: Record<string, unknown>) => "caveat" in d)).toBe(false);
    }, 30_000);
  });
});

describe("building_profile", () => {
  describe("activity timeline", () => {
    const address = { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" };
    function mockTimeline(options: { fail?: string; undated?: boolean } = {}) {
      fetchMock.mockImplementation(async (url: URL) => {
        const id = url.pathname.split("/").at(-1)!.replace(".json", "");
        const rows: Record<string, unknown[]> = {
          "wvxf-dwi5": [{ ...VIOLATION_ROW, inspectiondate: options.undated ? null : "2026-07-04T00:00:00.000" }],
          "ygpa-z7cr": [COMPLAINT_ROW], "59kj-x8nc": [LITIGATION_ROWS[0]], "6z8x-wfk4": [EVICTION_ROW],
        };
        if (id === "tesw-yqqr") return jsonResponse([REGISTRATION_ROW]);
        if (url.searchParams.has("$select")) return jsonResponse([]);
        if (id === options.fail) return jsonResponse({ error: true, message: "source unavailable" }, { ok: false, status: 400 });
        return jsonResponse(rows[id] ?? []);
      });
    }

    it("merges dated agency records newest-first with source links and distinct event meanings", async () => {
      mockTimeline();
      const body = payload(await call("building_profile", { ...address, include_timeline: true }));
      expect(body.activity_timeline.events.map((e: any) => e.source)).toEqual(["hpd_violations", "hpd_complaints", "executed_evictions", "hpd_litigation"]);
      expect(body.activity_timeline.events[0]).toMatchObject({ date_type: "inspection", record_id: VIOLATION_ROW.violationid });
      expect(body.activity_timeline.events[0].source_url).toContain("wvxf-dwi5");
      expect(body.activity_timeline.events[1].record.problem_id).toBe(COMPLAINT_ROW.problem_id);
      expect(body.activity_timeline).toMatchObject({ returned: 4, partial: false, more_available: false });
      expect(body.activity_timeline.note).toMatch(/not court outcomes/);
      expect(body.activity_timeline.note).toMatch(/not.*filings/);
    });

    it("limits the merged timeline and applies a since filter at every source", async () => {
      mockTimeline();
      const body = payload(await call("building_profile", { ...address, include_timeline: true, timeline_limit: 2, timeline_since: "2018-01-01" }));
      expect(body.activity_timeline.events).toHaveLength(2);
      expect(body.activity_timeline.more_available).toBe(true);
      const queries = fetchMock.mock.calls.map((c: any[]) => c[0] as URL).filter((u: URL) =>
        ["wvxf-dwi5", "ygpa-z7cr", "59kj-x8nc", "6z8x-wfk4"].some((id) => u.pathname.includes(id)) && !u.searchParams.has("$select"));
      expect(queries).toHaveLength(4);
      for (const query of queries) {
        expect(query.searchParams.get("$limit")).toBe("3");
        expect(query.searchParams.get("$where")).toContain(">= '2018-01-01T00:00:00'");
        expect(query.searchParams.get("$where")).toContain("IS NOT NULL");
      }
    });

    it("preserves the profile and other events when a timeline source fails", async () => {
      mockTimeline({ fail: "59kj-x8nc" });
      const body = payload(await call("building_profile", { ...address, include_timeline: true }));
      expect(body.registered_with_hpd).toBe(true);
      expect(body.activity_timeline.partial).toBe(true);
      expect(body.activity_timeline.events).toHaveLength(3);
      expect(body.activity_timeline.sources.hpd_litigation.error).toContain("source unavailable");
    });

    it("discloses records that cannot be placed on the timeline", async () => {
      mockTimeline({ undated: true });
      const body = payload(await call("building_profile", { ...address, include_timeline: true }));
      expect(body.activity_timeline.events).toHaveLength(3);
      expect(body.activity_timeline.partial).toBe(true);
      expect(body.activity_timeline.sources.hpd_violations.undated_returned).toBe(1);
    });

    it.each([{ include_timeline: "yes" }, { include_timeline: true, timeline_limit: 0 }, { timeline_limit: 5 }, { include_timeline: true, timeline_since: "2026-02-30" }])(
      "rejects invalid timeline controls before querying: %j", async (options) => {
        const result = await call("building_profile", { ...address, ...options });
        expect(result.isError).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  it("aggregates the nine sections from one resolved address", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])) // resolveBuilding: registrations
      .mockResolvedValueOnce(jsonResponse(CONTACT_ROWS)) // contacts
      .mockResolvedValueOnce(jsonResponse(VIOLATION_SUMMARY)) // violations by class
      .mockResolvedValueOnce(jsonResponse(COMPLAINT_SUMMARY)) // complaints by status
      .mockResolvedValueOnce(jsonResponse([{ casestatus: "CLOSED", n: "2" }])) // litigation
      .mockResolvedValueOnce(jsonResponse([{ eviction_address: "1520 SEDGWICK AVENUE", n: "3" }])) // eviction spellings
      .mockResolvedValueOnce(jsonResponse([{ n: "3" }])) // evictions count
      .mockResolvedValueOnce(jsonResponse([])) // aep
      .mockResolvedValueOnce(jsonResponse([])) // vacate
      .mockResolvedValueOnce(jsonResponse([])) // bedbug
      .mockResolvedValueOnce(jsonResponse([{ n: "7" }])); // hwo
    const body = payload(await call("building_profile", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.registered_with_hpd).toBe(true);
    expect(body.activity_timeline).toBeUndefined();
    expect(body.hpd_violations.total).toBe(1036);
    expect(body.hpd_violations.by_class.C).toBe(281);
    expect(body.hpd_complaints.by_status.OPEN).toBe(8);
    expect(body.hpd_litigation.total).toBe(2);
    expect(body.evictions_executed).toBe(3);
    expect(body.emergency_repair_charges).toBe(7);
    expect(body.aep.in_program_history).toBe(false);
    expect(body).toHaveProperty("record_scope");
    expect(String(body.next_steps)).toContain("true_owner");
  });

  it("profile scope says zero is not a clean bill", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_profile", { house_number: "9", street: "Empty St", borough: "Queens" }));
    expect(String(body.record_scope)).toContain("not that nothing happened");
  });

  // 6z8x-wfk4 stores one free-text address line, often with a house-number
  // RANGE and an abbreviated or mangled street. Live 2026-09-14:
  // '%2763 SEDGWICK AVENUE%' in the Bronx returns 0, while the stored spellings
  // are '2763-69 SEDGWICK AVE' and '2763-69 SEDGWICK AVE NUE'.
  describe("eviction address matching", () => {
    it("streetDistinctive strips the generic type word, keeps directionals (unit)", () => {
      expect(__test.streetDistinctive("Sedgwick Avenue")).toBe("SEDGWICK");
      expect(__test.streetDistinctive("Queens Boulevard")).toBe("QUEENS");
      expect(__test.streetDistinctive("E 138 Street")).toBe("E 138");
      expect(__test.streetDistinctive("Grand Concourse")).toBe("GRAND CONCOURSE");
      expect(__test.streetDistinctive("Avenue")).toBe("AVENUE"); // stripping to nothing falls back
    });

    it("houseNumberAnchored puts the number on a token boundary and escapes it (unit)", () => {
      expect(__test.houseNumberAnchored("eviction_address", "2763")).toBe(
        "(upper(eviction_address) like '2763 %' OR upper(eviction_address) like '2763-%'" +
          " OR upper(eviction_address) like '% 2763 %' OR upper(eviction_address) like '% 2763-%')",
      );
      // A wildcard in the caller's input stays literal.
      expect(__test.houseNumberAnchored("eviction_address", "1_0%")).toContain(
        "'1\\_0\\% %'",
      );
    });

    it("streetTypeWord names the stripped type word, or null (unit)", () => {
      expect(__test.streetTypeWord("Sedgwick Avenue")).toBe("AVENUE");
      expect(__test.streetTypeWord("White Plains Rd")).toBe("RD");
      expect(__test.streetTypeWord("Grand Concourse")).toBeNull();
      expect(__test.streetTypeWord("Avenue")).toBeNull(); // nothing left to strip
    });

    it("streetAnchored bounds the distinctive token and requires a type stem (unit)", () => {
      const w = __test.streetAnchored("eviction_address", "Ocean Avenue");
      // Bounded: '% OCEAN %' matches "1650 OCEAN PARKWAY", so the type stem is
      // what separates Ocean Avenue from Ocean Parkway.
      expect(w).toContain("upper(eviction_address) like '% OCEAN %'");
      expect(w).not.toContain("like '%OCEAN%'");
      expect(w).toContain("upper(eviction_address) like '%OCEAN AV%'");
      // A street with no type word carries no stem condition at all -- but it
      // still carries the directional exclusion, which is the only guard it has.
      const gc = __test.streetAnchored("eviction_address", "Grand Concourse");
      expect(gc).toContain(
        "(upper(eviction_address) like 'GRAND CONCOURSE %'" +
          " OR upper(eviction_address) like '% GRAND CONCOURSE %'" +
          " OR upper(eviction_address) like '% GRAND CONCOURSE'" +
          " OR upper(eviction_address) like 'GRAND CONCOURSE')",
      );
      expect(gc).not.toContain("GRAND CONCOURSE CO"); // no type stem arm
      expect(gc).toContain("NOT (");
      // A wildcard in the caller's input stays literal, on both arms.
      const esc = __test.streetAnchored("eviction_address", "A%B Street");
      expect(esc).toContain("'A\\%B %'");
      expect(esc).toContain("'%A\\%B ST%'");
    });

    // A DIRECTIONAL in front of the distinctive token names a different street,
    // and it is invisible to both arms above -- a street carrying no type word
    // (Broadway, Grand Concourse, Avenue X) gets the boundary arm alone. Live
    // 2026-09-15 against 6z8x-wfk4, without this clause building_profile for
    // 475 Broadway, Manhattan reported one executed eviction and it belonged to
    // 475 WEST BROADWAY; 88 Broadway reported 3, all West or East Broadway's.
    // With it: 475 / 341 / 482 / 88 Broadway -> 0, 424 Broadway -> its own 1,
    // 475 West Broadway -> its own 1.
    it("rejects a directional in front of the distinctive token (unit)", () => {
      const w = __test.streetAnchored("eviction_address", "Broadway");
      expect(w).toContain("NOT (");
      expect(w).toContain("upper(eviction_address) like '% WEST BROADWAY%'");
      expect(w).toContain("upper(eviction_address) like '% EAST BROADWAY%'");
      expect(w).toContain("upper(eviction_address) like '% W BROADWAY%'");
      expect(w).toContain("upper(eviction_address) like 'WEST BROADWAY%'");
      // The column mangles the gap between tokens, so the runs are enumerated
      // on this arm too.
      expect(w).toContain("upper(eviction_address) like '% WEST  BROADWAY%'");
      // A street with a type word gets it as well -- Morris Avenue must not
      // collect East Morris Avenue's rows either.
      expect(__test.streetAnchored("eviction_address", "Morris Avenue")).toContain(
        "upper(eviction_address) like '% EAST MORRIS%'",
      );
    });

    // Skipped when the caller's own street STARTS with a directional: it is
    // part of the distinctive token then, and excluding it would exclude the
    // building itself.
    it("does not exclude the caller's own directional street (unit)", () => {
      const w = __test.streetAnchored("eviction_address", "West Broadway");
      expect(w).not.toContain("NOT (");
      expect(w).toContain("upper(eviction_address) like '% WEST BROADWAY %'");
      expect(__test.streetAnchored("eviction_address", "E 138 Street")).not.toContain("NOT (");
    });

    // The stem must be the NEXT token, not merely present. A street whose name
    // is a prefix of a longer street in the same borough carries the stem
    // anyway: live 2026-09-14, with the stem free-floating, "590 MORRIS PARK
    // AVE" was 590 MORRIS AVENUE's only executed eviction and "632 MORRIS PARK
    // AVENUE" was 632's only one, both HPD-registered Bronx buildings.
    it("does not accept a type stem that belongs to a longer street name (unit)", () => {
      const w = __test.streetAnchored("eviction_address", "Morris Avenue");
      expect(w).not.toContain("upper(eviction_address) like '%AV%'");
      expect(w).toContain("upper(eviction_address) like '%MORRIS AV%'");
    });

    // The column stores runs of spaces between tokens ("3605 SEDGWICK    AVE
    // NUE"), and SoQL LIKE has no "one or more spaces" quantifier, so the runs
    // are enumerated rather than matched. Dropping the multi-space arms takes
    // 3605 Sedgwick Avenue from 17 executed evictions to 14.
    it("enumerates the space runs the column stores between tokens (unit)", () => {
      const w = __test.streetAnchored("eviction_address", "Sedgwick Avenue");
      for (const gap of [" ", "  ", "   ", "    ", "     ", "      ", "       ", "        "]) {
        expect(w).toContain(`upper(eviction_address) like '%SEDGWICK${gap}AV%'`);
      }
      expect(w).not.toContain("like '%SEDGWICK         AV%'"); // 9 spaces: bounded
    });

    // The abbreviation is not always a prefix of the caller's word. Taking the
    // first two letters of "ROAD" would require "RO" of a line reading
    // "3704 WHITE PLAINS RD"; live 2026-09-14, 4064 Bronx Boulevard drops from
    // 13 executed evictions to 0 under that rule.
    it("accepts the stored abbreviation for each type family (unit)", () => {
      const cases: [string, string, string][] = [
        ["White Plains Road", "WHITE PLAINS", "RD"],
        ["Bronx Boulevard", "BRONX", "BL"],
        ["Santa Monica Lane", "SANTA MONICA", "LN"],
        ["Lynn Court", "LYNN", "CT"],
        ["Crotona Parkway", "CROTONA", "PK"],
        ["Kings Highway", "KINGS", "HW"],
      ];
      for (const [street, dist, abbrevStem] of cases) {
        expect(__test.streetAnchored("eviction_address", street)).toContain(
          `upper(eviction_address) like '%${dist} ${abbrevStem}%'`,
        );
      }
    });

    it("counts an eviction stored as a hyphenated house-number range", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])) // registrations
        .mockResolvedValueOnce(jsonResponse([])) // contacts
        .mockResolvedValueOnce(jsonResponse([])) // violations
        .mockResolvedValueOnce(jsonResponse([])) // complaints
        .mockResolvedValueOnce(jsonResponse([])) // litigation
        .mockResolvedValueOnce(
          jsonResponse([
            { eviction_address: "2763-69 SEDGWICK AVE", n: "5" },
            { eviction_address: "2763-69 SEDGWICK AVE NUE", n: "4" },
          ]),
        )
        .mockResolvedValueOnce(jsonResponse([{ n: "9" }])) // headline count, its own aggregate
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("building_profile", { house_number: "2763", street: "Sedgwick Avenue", borough: "Bronx" }));

      expect(body.evictions_executed).toBe(9);
      expect(body.evictions_matched_addresses).toEqual([
        { address: "2763-69 SEDGWICK AVE", count: 5 },
        { address: "2763-69 SEDGWICK AVE NUE", count: 4 },
      ]);
      // Anchored on house number + distinctive token, NOT the composed string
      // that matches none of the stored spellings.
      const w = whereOf(5);
      expect(w).toContain("upper(eviction_address) like '2763-%'");
      expect(w).toContain("upper(eviction_address) like '% SEDGWICK %'");
      // The street side is anchored too, so the distinctive token cannot match
      // inside a longer word, and a stem of the type word must appear.
      expect(w).not.toContain("upper(eviction_address) like '%SEDGWICK%'");
      expect(w).toContain("upper(eviction_address) like '%SEDGWICK AV%'");
      expect(w).not.toContain("2763 SEDGWICK AVENUE");
      expect(w).toContain("borough in ('BRONX')");
    });

    // Every HPD section matches the caller's street as a SUBSTRING, so
    // "Tremont Avenue" resolves a building registered as EAST TREMONT AVENUE.
    // The eviction anchor is exact on the distinctive token, so it must use the
    // street HPD has on FILE, or the directional exclusion drops the building's
    // own rows (live 2026-09-15: 1960 Tremont Avenue read 1 where the
    // registered street returns 10).
    it("anchors evictions on the registered street when the caller typed a fragment of it", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([{ ...REGISTRATION_ROW, streetname: "EAST TREMONT AVENUE" }]))
        .mockResolvedValueOnce(jsonResponse([])) // contacts
        .mockResolvedValueOnce(jsonResponse([])) // violations
        .mockResolvedValueOnce(jsonResponse([])) // complaints
        .mockResolvedValueOnce(jsonResponse([])) // litigation
        .mockResolvedValueOnce(jsonResponse([{ eviction_address: "1960 EAST TREMONT AVENUE", n: "6" }]))
        .mockResolvedValueOnce(jsonResponse([{ n: "10" }]))
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("building_profile", { house_number: "1960", street: "Tremont Avenue", borough: "Bronx" }));

      expect(body.evictions_executed).toBe(10);
      expect(body.evictions_street_matched).toBe("EAST TREMONT AVENUE");
      const w = whereOf(5);
      expect(w).toContain("upper(eviction_address) like '1960-%'");
      expect(w).toContain("TREMONT");
      // Anchored on HPD's spelling, so its own directional is not excluded.
      expect(w).not.toMatch(/not like '%EAST TREMONT/i);
    });

    it("omits evictions_street_matched when the caller's street is the registered one", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])) // SEDGWICK AVENUE
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("building_profile", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
      expect(body.evictions_street_matched).toBeUndefined();
    });

    // The grouped address page stops at EVICTION_ADDRESS_CAP distinct
    // spellings. Summing it would make that display cap the headline count,
    // so the count comes from its own aggregate over the same $where.
    it("takes evictions_executed from a count query, not the capped address page", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])) // registrations
        .mockResolvedValueOnce(jsonResponse([])) // contacts
        .mockResolvedValueOnce(jsonResponse([])) // violations
        .mockResolvedValueOnce(jsonResponse([])) // complaints
        .mockResolvedValueOnce(jsonResponse([])) // litigation
        .mockResolvedValueOnce(
          jsonResponse([{ eviction_address: "2763-69 SEDGWICK AVE", n: "5" }]),
        )
        .mockResolvedValueOnce(jsonResponse([{ n: "41" }])) // the real total
        .mockResolvedValue(jsonResponse([]));
      const body = payload(await call("building_profile", { house_number: "2763", street: "Sedgwick Avenue", borough: "Bronx" }));

      expect(body.evictions_executed).toBe(41);
      expect(body.evictions_matched_addresses).toEqual([{ address: "2763-69 SEDGWICK AVE", count: 5 }]);
      // Same $where on both, so the count describes the listed match.
      const calls = fetchMock.mock.calls.filter((c) =>
        String((c[0] as URL).pathname).includes(EVICTIONS_DATASET),
      );
      expect(calls).toHaveLength(2);
      expect((calls[1][0] as URL).searchParams.get("$select")).toBe("count(1) as n");
      expect((calls[1][0] as URL).searchParams.get("$where")).toBe(
        (calls[0][0] as URL).searchParams.get("$where"),
      );
    });

    // The house number must not match inside a longer one. Live 2026-09-14
    // the unanchored '%20%SEDGWICK%' in the Bronx returned 13 executed
    // evictions, every one of them 1520 SEDGWICK AVENUE's; anchored, 0.
    it("does not read a longer house number's evictions onto this building", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("building_profile", { house_number: "20", street: "Sedgwick Avenue", borough: "Bronx" });
      const w = whereOfDataset(EVICTIONS_DATASET);
      expect(w).not.toContain("'%20%SEDGWICK%'");
      expect(w).toContain("upper(eviction_address) like '20 %'");
      expect(w).toContain("upper(eviction_address) like '% 20 %'");
    });

    // The same widening one axis over. Live 2026-09-14 the unanchored street
    // side returned 3 executed evictions for 1650 Ocean Avenue, Brooklyn, all
    // three of them 1650 OCEAN PARKWAY's, on a registered building with none of
    // its own; anchored, 0. Two streets in one borough routinely share the
    // distinctive token.
    it("does not read another street's evictions onto this building", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("building_profile", { house_number: "1650", street: "Ocean Avenue", borough: "Brooklyn" });
      const w = whereOfDataset(EVICTIONS_DATASET);
      expect(w).not.toContain("upper(eviction_address) like '%OCEAN%'");
      expect(w).toContain("upper(eviction_address) like '% OCEAN %'");
      expect(w).toContain("upper(eviction_address) like '%OCEAN AV%'");
      expect(w).toContain("borough in ('BROOKLYN','KINGS')");
    });

    // The residual of the case above: bounding the distinctive token is not
    // enough when the OTHER street's name extends this one. "590 MORRIS PARK
    // AVE" clears '% MORRIS %' and carries AV, and live 2026-09-14 it was the
    // only executed eviction the profile reported for 590 Morris Avenue, Bronx
    // (buildingid 97665). 632 the same; 562 Morris Avenue read 7 where 6 are
    // its own. Requiring the stem to FOLLOW the token takes those to 0/0/6.
    it("does not read a longer street name's evictions onto this building", async () => {
      fetchMock.mockResolvedValue(jsonResponse([]));
      await call("building_profile", { house_number: "590", street: "Morris Avenue", borough: "Bronx" });
      const w = whereOfDataset(EVICTIONS_DATASET);
      expect(w).toContain("upper(eviction_address) like '% MORRIS %'");
      expect(w).toContain("upper(eviction_address) like '%MORRIS AV%'");
      // The free-floating stem is what matched "590 MORRIS PARK AVE".
      expect(w).not.toContain("upper(eviction_address) like '%AV%'");
    });
  });

  // building_profile is the tool the description tells the model to START
  // HERE with, and it was the only per-building tool with no zero-result note:
  // a de-hyphenated outer-borough number returned an all-zero profile
  // (violations, complaints, litigation, evictions, AEP, vacate, bedbug, HWO)
  // with nothing saying which spellings were tried or that the street is
  // substring-matched. For a tenant that reads as a clean building.
  it("says what it tried when every section reads zero", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_profile", { house_number: "12015", street: "Example Street", borough: "Queens" }));

    expect(body.registered_with_hpd).toBe(false);
    expect(body.hpd_violations).toMatchObject({ total: 0 });
    expect(body.evictions_executed).toBe(0);
    expect(String(body.note)).toContain("Tried house-number spellings: 12015, 120-15");
    expect(String(body.note)).toMatch(/substring/);
  });

  // The note is for a profile that found nothing, not for a registered
  // building that is genuinely clean — that one gets no note at all.
  it("stays quiet when the building resolved but has nothing on file", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW])).mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_profile", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));
    expect(body.registered_with_hpd).toBe(true);
    expect(body.note).toBeUndefined();
  });

  // Nor for an unregistered building that still has rows somewhere: "No rows
  // matched" would be a false claim.
  it("stays quiet when unregistered but violations exist", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([])) // registrations "12015"
      .mockResolvedValueOnce(jsonResponse([])) // registrations "120-15"
      .mockResolvedValueOnce(jsonResponse([{ class: "C", n: "3" }])) // violations
      .mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_profile", { house_number: "12015", street: "Example Street", borough: "Queens" }));
    expect(body.hpd_violations).toMatchObject({ total: 3 });
    expect(body.note).toBeUndefined();
  });

  // Same repetition as who_owns: the profile's contacts call must not ship a
  // building's owner list 87 times over.
  it("dedupes the per-building repetition in its contacts section", async () => {
    // The grouped shape the server returns: one row per identity, each
    // standing for the 87 buildings the registration covers.
    const repeated = CONTACT_ROWS.map((c) => ({ ...c, n: "87" }));
    fetchMock
      .mockResolvedValueOnce(jsonResponse([REGISTRATION_ROW]))
      .mockResolvedValueOnce(jsonResponse(repeated))
      .mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_profile", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(body.contacts).toHaveLength(3); // 261 filings, 3 identities
    expect(body.contact_filings).toBe(261);
    expect(urlOf(1).searchParams.get("$group")).toContain("businesszip");
  });
});

describe("dob_building", () => {
  it("uses the numeric DOB borough code and the community-board prefix for complaints", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ violation_category: "V-DOB VIOLATION - ACTIVE", n: "4" }]))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            isn_dob_bis_viol: "1",
            number: "V123",
            issue_date: "20240105",
            violation_type_code: "LL6291",
            violation_category: "V-DOB VIOLATION - ACTIVE",
            description: "BOILER DEFECT",
          },
        ]),
      )
      .mockResolvedValueOnce(jsonResponse([{ status: "ACTIVE", n: "2" }]))
      .mockResolvedValueOnce(
        jsonResponse([
          { complaint_number: "5551", status: "ACTIVE", date_entered: "01/05/2024", complaint_category: "45", community_board: "205" },
        ]),
      );
    const body = payload(await call("dob_building", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx" }));

    expect(whereOf(0)).toContain("boro='2'"); // numeric-as-text DOB code, not BRONX
    expect(whereOf(2)).toContain("starts_with(community_board, '2')");
    expect(body.violations.total_matching).toBe(4);
    expect(body.violations.results[0].description).toBe("BOILER DEFECT");
    expect(body.complaints.by_status.ACTIVE).toBe(2);
    expect(body).toHaveProperty("record_scope");
  });
});

describe("building_311", () => {
  it("defaults to the heat/hot-water types and returns newest-first with a status summary", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ status: "CLOSED", n: "11" }]))
      .mockResolvedValueOnce(
        jsonResponse([
          {
            unique_key: "1",
            created_date: "2026-01-15T08:00:00",
            complaint_type: "HEAT/HOT WATER",
            descriptor: "ENTIRE BUILDING",
            status: "CLOSED",
            incident_address: "1520 SEDGWICK AVENUE",
          },
        ]),
      );
    const body = payload(await call("building_311", { address: "1520 Sedgwick Avenue", borough: "Bronx" }));

    expect(whereOf(0)).toContain("upper(complaint_type) in ('HEAT/HOT WATER','HEATING')");
    expect(whereOf(0)).toContain("upper(incident_address) like '%1520 SEDGWICK AVENUE%'");
    expect(urlOf(1).searchParams.get("$order")).toBe("created_date DESC");
    expect(body.summary.total_matching).toBe(11);
    expect(body.results[0].complaint_type).toBe("HEAT/HOT WATER");
    expect(body).toHaveProperty("record_scope");
  });

  it("an explicit complaint_type replaces the heat default and is escaped", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_311", { address: "1 Main St", borough: "Queens", complaint_type: "Rodent's" }));
    expect(whereOf(0)).toContain("upper(complaint_type)='RODENT''S'");
    expect(whereOf(0)).not.toContain("HEATING");
    expect(body.summary.total_matching).toBe(0);
    expect(String(body.note)).toContain("combined line");
  });
});



describe("ux fixes 1.1.1", () => {
  it("a zero-result building lookup names the tried variants and the substring trick", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("building_violations", { house_number: "120 15", street: "Sedgwich Av", borough: "Queens" }));
    expect(body.summary.total_matching).toBe(0);
    const note = String(body.note);
    expect(note).toContain("Tried house-number spellings:");
    expect(note).toContain("120-15"); // the variant it already tried, named
    expect(note).toContain("substring");
  });

  it("who_owns miss teaches the same rescues", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const body = payload(await call("who_owns", { house_number: "12015", street: "Queens Boulevard", borough: "Queens" }));
    expect(body.found).toBe(false);
    expect(String(body.note)).toContain("120-15");
    expect(String(body.note)).toContain("substring-matched");
  });

  it("true_owner chases the latest DEED when the newest documents hold none", async () => {
    const SUBM = { document_id: "2025081500001001", doc_type: "SUBM", recorded_datetime: "2025-08-15T00:00:00.000" };
    const DEED = { document_id: "2019010100001001", doc_type: "DEED", document_date: "2018-12-20T00:00:00.000", recorded_datetime: "2019-01-01T00:00:00.000", document_amt: "12500000" };
    fetchMock
      .mockResolvedValueOnce(jsonResponse([PLUTO_ROW])) // pluto
      .mockResolvedValueOnce(jsonResponse([{ document_id: "2025081500001001" }, { document_id: "2019010100001001" }])) // legals
      .mockResolvedValueOnce(jsonResponse([SUBM])) // newest N: no deed
      .mockResolvedValueOnce(jsonResponse([])) // parties for shown docs
      .mockResolvedValueOnce(jsonResponse([DEED])) // the deed chase
      .mockResolvedValueOnce(jsonResponse(ACRIS_PARTY_ROWS)) // deed parties
      .mockResolvedValueOnce(jsonResponse([])); // speculation
    const body = payload(await call("true_owner", { house_number: "1520", street: "Sedgwick Avenue", borough: "Bronx", docs_limit: 1 }));
    expect(body.latest_deed).not.toBeNull();
    expect(body.latest_deed.doc_type).toBe("DEED");
    expect(body.latest_deed.party_2).toEqual(["WFHA 1520 SEDGWICK LP"]);
    // The deed-chase where clause filters the doc family server-side.
    const deedCall = fetchMock.mock.calls.find((c: unknown[]) => String((c[0] as URL).searchParams.get("$where") ?? "").includes("doc_type like 'DEED%'"));
    expect(deedCall).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// query.house_number / query.house_number_searched carry ONE meaning in every
// tool that retries house-number spellings: house_number is the spelling that
// matched the record, house_number_searched is the caller's own input, present
// only when the two differ. true_owner once published them the other way round,
// so a caller reading house_number got a spelling that had matched nothing.
// ---------------------------------------------------------------------------

describe("house_number / house_number_searched: one meaning across tools", () => {
  // Every query whose $where names the stored spelling "120-15" hits; every
  // other query (the caller's literal "12015") is a silent zero. Aggregate
  // queries get a count row, detail queries get a row carrying the address.
  function hitOnlyTheStoredSpelling() {
    fetchMock.mockImplementation(async (url: URL) => {
      const where = url.searchParams.get("$where") ?? "";
      if (!where.includes("120-15")) return jsonResponse([]);
      if ((url.searchParams.get("$select") ?? "").includes("count(")) {
        return jsonResponse([{ class: "A", complaint_status: "OPEN", casestatus: "OPEN", status: "OPEN", n: "1" }]);
      }
      return jsonResponse([
        {
          ...PLUTO_ROW,
          address: "120-15 EXAMPLE STREET",
          bbl: "4012340001.00000000",
          housenumber: "120-15",
          house_number: "120-15",
          streetname: "EXAMPLE STREET",
          registrationid: "1",
        },
      ]);
    });
  }

  const TOOLS = [
    "building_violations",
    "building_complaints",
    "who_owns",
    "landlord_litigation",
    "building_profile",
    "true_owner",
  ];

  for (const tool of TOOLS) {
    it(`${tool}: house_number is the matched spelling, house_number_searched the caller's input`, async () => {
      hitOnlyTheStoredSpelling();
      const body = payload(await call(tool, { house_number: "12015", street: "Example Street", borough: "Queens" }));
      expect(body.query.house_number).toBe("120-15");
      expect(body.query.house_number_searched).toBe("12015");
    });
  }
});

describe("response cache", () => {
  // HPD refreshes its extracts every 8 hours, so a repeat query inside that
  // window cannot have a different answer. These pin the two properties that
  // make the cache safe rather than merely fast.
  it("serves a repeated query without a second request", async () => {
    fetchMock.mockResolvedValue(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats different params as different keys", async () => {
    fetchMock.mockResolvedValue(jsonResponse([EVICTION_ROW]));
    await call("eviction_lookup", { court_index_number: "123456/24" });
    await call("eviction_lookup", { court_index_number: "999999/24" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failure, so a wobble is not pinned for the process", async () => {
    fetchMock.mockResolvedValue(textResponse("boom", { ok: false, status: 500 }));
    const bad: any = await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(bad.isError).toBe(true);
    const callsAfterFailure = fetchMock.mock.calls.length;

    fetchMock.mockResolvedValue(jsonResponse([EVICTION_ROW]));
    const good: any = await call("eviction_lookup", { court_index_number: "123456/24" });
    expect(good.isError).toBeFalsy();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFailure);
  });
});

// ---------------------------------------------------------------------------
// Environment knobs. Each is read once at import, so a bad value is baked in
// for the life of the process — and NaN does not fail loudly, it disables the
// thing it configures. These cases re-import the module with the var set.
// ---------------------------------------------------------------------------

describe("environment knob validation", () => {
  const KNOBS = ["SODA_HTTP_ATTEMPTS", "SODA_CACHE_TTL_MS", "SODA_CACHE_MAX"];
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  afterEach(() => {
    for (const k of KNOBS) delete process.env[k];
    vi.resetModules();
  });

  async function loadWith(name: string, value: string) {
    for (const k of KNOBS) delete process.env[k];
    process.env[name] = value;
    stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.resetModules();
    return (await import("../server.js")) as typeof import("../server.js");
  }

  async function connect(mod: typeof import("../server.js")) {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "knob-test", version: "1.0.0" }, { capabilities: {} });
    await Promise.all([mod.createServer().connect(st), c.connect(ct)]);
    return c;
  }
  const violArgs = (houseNumber: string) => ({ house_number: houseNumber, street: "Anystreet", borough: "Bronx" });

  it(
    "SODA_HTTP_ATTEMPTS: a non-numeric value falls back to 3 attempts, not zero",
    async () => {
      const mod = await loadWith("SODA_HTTP_ATTEMPTS", "three");
      expect(mod.__test.config.HTTP_ATTEMPTS).toBe(3);
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("SODA_HTTP_ATTEMPTS"));

      const c = await connect(mod);
      fetchMock.mockResolvedValue(jsonResponse({ error: true, message: "upstream wobble" }, { ok: false, status: 503 }));
      const res: any = await c.callTool({ name: "building_violations", arguments: violArgs("1") });

      expect(res.isError).toBe(true);
      // A NaN cap skips the loop body entirely: no request is made and the
      // handler renders the undefined `last` as "Error: undefined".
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(res.content[1].text).toContain("upstream wobble");
      expect(res.content[1].text).not.toMatch(/undefined/);
    },
    30_000,
  );

  it("SODA_CACHE_TTL_MS: a non-numeric value falls back to the 8h default, and entries still expire", async () => {
    const mod = await loadWith("SODA_CACHE_TTL_MS", "soon");
    expect(mod.__test.config.CACHE_TTL_MS).toBe(8 * 60 * 60 * 1000);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("SODA_CACHE_TTL_MS"));

    const c = await connect(mod);
    fetchMock.mockResolvedValue(jsonResponse([]));
    // Date.now is the clock the cache reads; setTimeout is left real so the
    // outbound throttle still behaves.
    const t0 = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      await c.callTool({ name: "building_violations", arguments: violArgs("1") });
      const afterFirst = fetchMock.mock.calls.length;
      await c.callTool({ name: "building_violations", arguments: violArgs("1") });
      expect(fetchMock.mock.calls.length).toBe(afterFirst); // served from cache

      nowSpy.mockReturnValue(t0 + 8 * 60 * 60 * 1000 + 1_000);
      await c.callTool({ name: "building_violations", arguments: violArgs("1") });
      expect(fetchMock.mock.calls.length).toBeGreaterThan(afterFirst); // expired, refetched
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("SODA_CACHE_MAX: a non-numeric value falls back to 300, and eviction runs at the configured cap", async () => {
    // Two halves on purpose. Below 301 entries a NaN cap and the 300 default are
    // behaviourally identical (`size > NaN` and `size > 300` are both false), so
    // no cheap behavioural test separates them: the resolved value is asserted
    // directly, and the eviction loop is proven at a small valid cap.
    const bad = await loadWith("SODA_CACHE_MAX", "lots");
    expect(bad.__test.config.CACHE_MAX).toBe(300);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("SODA_CACHE_MAX"));

    const mod = await loadWith("SODA_CACHE_MAX", "2");
    expect(mod.__test.config.CACHE_MAX).toBe(2);
    const c = await connect(mod);
    fetchMock.mockResolvedValue(jsonResponse([]));

    // who_owns with a Bronx address is exactly ONE fetch per zero result (one
    // house-number spelling, and no cross-borough probe — that rescue belongs
    // to building_violations / building_complaints / building_profile, whose
    // zero path is now two fetches and would double every count below).
    const ownArgs = (hn: string) => ({ house_number: hn, street: "Anystreet", borough: "Bronx" });
    for (const hn of ["1", "2", "3"]) await c.callTool({ name: "who_owns", arguments: ownArgs(hn) });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // Inserting "3" evicted "1" (oldest), so asking for it again refetches...
    await c.callTool({ name: "who_owns", arguments: ownArgs("1") });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    // ... while "3" is still resident.
    await c.callTool({ name: "who_owns", arguments: ownArgs("3") });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("an out-of-range or empty value is handled without throwing at import", async () => {
    expect((await loadWith("SODA_HTTP_ATTEMPTS", "0")).__test.config.HTTP_ATTEMPTS).toBe(3);
    expect((await loadWith("SODA_CACHE_MAX", "-5")).__test.config.CACHE_MAX).toBe(300);
    expect((await loadWith("SODA_CACHE_TTL_MS", "1.5")).__test.config.CACHE_TTL_MS).toBe(8 * 60 * 60 * 1000);
    // 0 is the documented way to disable the cache and must survive.
    expect((await loadWith("SODA_CACHE_TTL_MS", "0")).__test.config.CACHE_TTL_MS).toBe(0);
    expect((await loadWith("SODA_CACHE_TTL_MS", "  ")).__test.config.CACHE_TTL_MS).toBe(8 * 60 * 60 * 1000);
  });
});

// ---------------------------------------------------------------------------
// The handshake's serverInfo is what a client or registry reads. It is a
// hand-written literal, so nothing but this test keeps it equal to the package
// version — it had drifted to 1.1.0 against a 1.1.1 package.
// ---------------------------------------------------------------------------

describe("serverInfo version", () => {
  it("matches package.json", async () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { name: string; version: string };
    const info = client.getServerVersion();
    expect(info?.version).toBe(pkg.version);
    expect(info?.name).toBe("mcp-nychousing");
  });

  it("the .mcpb manifest carries the same version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as {
      version: string;
      server: { entry_point: string; mcp_config: { args: string[] } };
      user_config: Record<string, { required?: boolean; sensitive?: boolean; type: string }>;
    };
    expect(manifest.version).toBe(pkg.version);
    // The app token raises a rate limit; it does not gate access.
    expect(manifest.user_config.app_token).toMatchObject({ type: "string", required: false, sensitive: true });
    expect(manifest.server.mcp_config.args.join(" ")).toContain(manifest.server.entry_point);
  });
});

// MCP security audit 2026-11-25, the fairrent finding found here too (2026-11-26): Node's fetch refuses a
// header value holding a line break and quotes the whole value in its error, which reaches the model.
// The stub builds real Headers, so it fails exactly as fetch does.
describe("an app token a header cannot carry", () => {
  it.each(["SECRET-TOKEN-123\r\nX: y", "SECRET\tTOKEN-123", "SECRET TOKEN-123"])(
    "RED LEG: is refused without quoting it (%j)",
    async (bad) => {
      process.env.NYC_APP_TOKEN = bad;
      fetchMock.mockImplementation(async (_url: unknown, init: any) => {
        new Headers(init?.headers);
        return jsonResponse([EVICTION_ROW]);
      });
      const r: any = await call("eviction_lookup", { court_index_number: "123456/24" });
      const text = r.content.map((c: any) => c.text).join("\n");
      expect(r.isError).toBe(true);
      expect(text).not.toMatch(/TOKEN-123/);
      expect(text).toMatch(/NYC_APP_TOKEN/);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
