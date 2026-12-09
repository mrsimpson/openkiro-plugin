import { HttpsProxyAgent } from "https-proxy-agent";

/**
 * The AWS SDK client that sends the model requests does not read HTTPS_PROXY (the fetch of the
 * runtime does). Inside a sandbox whose only way out is a proxy, the requests would fail with
 * "Cannot connect to API". So the client gets a request handler that goes through the proxy named
 * by the environment, the way curl and fetch do.
 */

type Env = Record<string, string | undefined>;

/** Returns the proxy for an https request to host, or undefined when none is set or NO_PROXY names the host. */
export function proxyFor(host: string, env: Env = process.env): string | undefined {
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  if (!proxy) return undefined;
  const noProxy = env.NO_PROXY || env.no_proxy || "";
  const name = host.toLowerCase();
  for (const raw of noProxy.split(",")) {
    const entry = raw.trim().toLowerCase().replace(/:\d+$/, "");
    if (!entry) continue;
    if (entry === "*") return undefined;
    const suffix = entry.replace(/^\*?\./, "");
    if (name === suffix || name.endsWith("." + suffix)) return undefined;
  }
  return proxy;
}

/**
 * Returns the options for the request handler of the SDK client: an https agent that tunnels
 * through the proxy of the environment, or undefined when no proxy applies. The client builds its
 * own handler from these options, so the plugin needs no direct dependency on the handler package.
 */
export function proxyRequestHandler(
  host: string,
  env: Env = process.env,
): { httpsAgent: HttpsProxyAgent<string> } | undefined {
  const proxy = proxyFor(host, env);
  if (!proxy) return undefined;
  return { httpsAgent: new HttpsProxyAgent(proxy) };
}
