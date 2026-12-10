// A loopback stand-in for an agent session's egress proxy (INFRA-0008): it
// appends every byte a client sends to <record-file>, then closes the
// connection, so a CONNECT tunnel never opens and nothing leaves the
// machine. Writes its port to <port-file> once listening.
// Usage: node connect-recorder.mjs <record-file> <port-file>
import { createServer } from "node:net";
import { appendFileSync, writeFileSync } from "node:fs";

const [record, portFile] = process.argv.slice(2);
const server = createServer((socket) => {
  socket.on("data", (chunk) => {
    appendFileSync(record, chunk);
    socket.destroy();
  });
  socket.on("error", () => {});
});
server.listen(0, "127.0.0.1", () => writeFileSync(portFile, String(server.address().port)));
