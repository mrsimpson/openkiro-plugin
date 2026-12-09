import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { proxyFor } from "./proxy.js";
import { createSdkClient, clearSdkClientCache } from "./sdk-client.js";

describe("proxyFor", () => {
  it("returns nothing without a proxy variable", () => {
    expect(proxyFor("q.us-east-1.amazonaws.com", {})).toBeUndefined();
  });

  it("reads HTTPS_PROXY and https_proxy", () => {
    expect(proxyFor("q.us-east-1.amazonaws.com", { HTTPS_PROXY: "http://p:1" })).toBe("http://p:1");
    expect(proxyFor("q.us-east-1.amazonaws.com", { https_proxy: "http://p:2" })).toBe("http://p:2");
  });

  it("skips hosts that NO_PROXY names, by name, suffix or wildcard", () => {
    const base = { HTTPS_PROXY: "http://p:1" };
    expect(proxyFor("q.us-east-1.amazonaws.com", { ...base, NO_PROXY: "q.us-east-1.amazonaws.com" })).toBeUndefined();
    expect(proxyFor("q.us-east-1.amazonaws.com", { ...base, NO_PROXY: ".amazonaws.com" })).toBeUndefined();
    expect(proxyFor("q.us-east-1.amazonaws.com", { ...base, no_proxy: "localhost, *.amazonaws.com" })).toBeUndefined();
    expect(proxyFor("q.us-east-1.amazonaws.com", { ...base, NO_PROXY: "*" })).toBeUndefined();
  });

  it("does not skip a host that only looks similar", () => {
    const env = { HTTPS_PROXY: "http://p:1", NO_PROXY: "localhost,127.0.0.1" };
    expect(proxyFor("q.us-east-1.amazonaws.com", env)).toBe("http://p:1");
    expect(proxyFor("evilamazonaws.com", { HTTPS_PROXY: "http://p:1", NO_PROXY: "amazonaws.com" })).toBe("http://p:1");
  });
});

describe("sdk client through a proxy", () => {
  const saved = { a: process.env.HTTPS_PROXY, b: process.env.https_proxy, c: process.env.NO_PROXY, d: process.env.no_proxy };
  let server: http.Server | undefined;

  afterEach(() => {
    clearSdkClientCache();
    for (const [k, v] of [["HTTPS_PROXY", saved.a], ["https_proxy", saved.b], ["NO_PROXY", saved.c], ["no_proxy", saved.d]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    server?.close();
    server = undefined;
  });

  /** Starts a proxy that records CONNECT requests and refuses them, so no request leaves the test. */
  async function refusingProxy(): Promise<{ url: string; connects: string[] }> {
    const connects: string[] = [];
    server = http.createServer();
    server.on("connect", (req, socket) => {
      connects.push(req.url ?? "");
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, connects };
  }

  it("sends the request of the client to the proxy of the environment", async () => {
    // The proxy refuses the tunnel, so the call fails; what counts is that it asked the proxy for q.<region>.amazonaws.com.
    const proxy = await refusingProxy();
    process.env.HTTPS_PROXY = proxy.url;
    delete process.env.NO_PROXY;
    delete process.env.no_proxy;

    const client = createSdkClient({ access: "token" } as never, "us-east-1");
    const { GenerateAssistantResponseCommand } = await import("@aws/codewhisperer-streaming-client");
    await client
      .send(new GenerateAssistantResponseCommand({ conversationState: { chatTriggerType: "MANUAL", currentMessage: { userInputMessage: { content: "x" } } } } as never))
      .catch(() => undefined);

    expect(proxy.connects).toContain("q.us-east-1.amazonaws.com:443");
  });
});
