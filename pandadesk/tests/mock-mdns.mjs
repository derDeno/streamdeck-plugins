import dns from "node:dns";

// Keep the plugin process on loopback. A dual-stack lookup would outlast the first press.
const lookup = dns.lookup;
dns.lookup = (hostname, options, callback) => {
  if (hostname === "mock-resave.local") {
    console.log("lookup", options.family);
    if (options.family === 4) return queueMicrotask(() => callback(null, "127.0.0.1", 4));
    return queueMicrotask(() => callback(new Error("No IPv6 response")));
  }
  if (hostname === "mock-v6.local") {
    if (options.family === 6) return queueMicrotask(() => callback(null, "::1", 6));
    return queueMicrotask(() => callback(Object.assign(new Error("No IPv4 address"), { code: "ENOTFOUND" })));
  }
  if (hostname !== "mock-desk.local") return lookup(hostname, options, callback);
  if (options.family !== 4) return setTimeout(() => callback(new Error("No IPv6 response")), 2700);
  queueMicrotask(() => callback(null, "127.0.0.1", 4));
};
