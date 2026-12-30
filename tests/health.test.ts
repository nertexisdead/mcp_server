import { afterEach, describe, expect, it, vi } from "vitest";
import { checkHealth } from "../src/lib/stacks.js";

function fetchMock(impl: () => Promise<unknown>): ReturnType<typeof vi.fn> {
  return vi.fn(impl);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("checkHealth default (expect ok)", () => {
  it("2xx counts as alive", async () => {
    vi.stubGlobal("fetch", fetchMock(async () => ({ ok: true, status: 200 })));
    const res = await checkHealth("http://127.0.0.1:8080/");
    expect(res.ok).toBe(true);
    expect(res.httpStatus).toBe(200);
    expect(typeof res.latencyMs).toBe("number");
  });

  it("404 fails (strict default)", async () => {
    vi.stubGlobal("fetch", fetchMock(async () => ({ ok: false, status: 404 })));
    const res = await checkHealth("http://127.0.0.1:8090/");
    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(404);
  });
});

describe("checkHealth expect any", () => {
  it("any HTTP response counts as alive, even 404/500", async () => {
    vi.stubGlobal("fetch", fetchMock(async () => ({ ok: false, status: 404 })));
    const notFound = await checkHealth("http://127.0.0.1:8090/", { expect: "any" });
    expect(notFound.ok).toBe(true);
    expect(notFound.httpStatus).toBe(404);

    vi.stubGlobal("fetch", fetchMock(async () => ({ ok: false, status: 500 })));
    const serverError = await checkHealth("http://127.0.0.1:8090/", { expect: "any" });
    expect(serverError.ok).toBe(true);
    expect(serverError.httpStatus).toBe(500);
  });

  it("fetch failure still fails", async () => {
    vi.stubGlobal("fetch", fetchMock(async () => {
      throw new Error("ECONNREFUSED");
    }));
    const res = await checkHealth("http://127.0.0.1:8090/", { expect: "any" });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("ECONNREFUSED");
  });
});

describe("checkHealth host header", () => {
  it("passes the Host header through to fetch", async () => {
    const mock = fetchMock(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", mock);
    await checkHealth("http://127.0.0.1:8090/", { host: "esg-arm2.localhost" });
    expect(mock).toHaveBeenCalledWith("http://127.0.0.1:8090/", expect.objectContaining({
      headers: { host: "esg-arm2.localhost" },
    }));
  });

  it("no host option means no headers key", async () => {
    const mock = fetchMock(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", mock);
    await checkHealth("http://127.0.0.1/");
    expect(mock).toHaveBeenCalledWith("http://127.0.0.1/", expect.not.objectContaining({ headers: expect.anything() }));
  });
});
