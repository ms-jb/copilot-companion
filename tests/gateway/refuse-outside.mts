// Preloaded with `node --import` so a script under test can't leave this machine: every connection to
// a host other than loopback is reported on stderr and refused before any DNS lookup.
import net from "node:net";

const LOCAL = new Set(["127.0.0.1", "::1", "localhost"]);
const connect = Reflect.get(net.Socket.prototype, "connect") as (...args: unknown[]) => net.Socket;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  // Called as (options), (port, host) or, from inside Node, with one normalized [options, callback].
  const [first, second] = args;
  const options = (Array.isArray(first) ? first[0] : first) as { host?: string } | number;
  const named = typeof options === "object" ? options.host : second;
  const host = typeof named === "string" ? named : "localhost";
  if (LOCAL.has(host)) return Reflect.apply(connect, this, args);
  process.stderr.write(`outside connection: ${host}\n`);
  return this.destroy(new Error("outside connection refused"));
};
