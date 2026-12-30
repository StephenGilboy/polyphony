// Loaded before the comparison and before Sonometer (OVT-0019): every connection
// they try is refused, those of fetch too. Node's permission model would do, but
// a child gets it as well, and it takes away the fsync that Sonometer's records need.
import { Socket } from "node:net";

Socket.prototype.connect = () => {
  throw new Error("the comparison uses no network");
};
