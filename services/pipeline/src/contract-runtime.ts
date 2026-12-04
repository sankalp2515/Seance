/**
 * The small slice of the pipeline the testament-contract checker needs (load a port, load properties).
 * The vendored checker in exported repos is bundled from this entry, so it never pulls in AWS or model SDKs.
 */
export { loadPort, PortLoadError } from "./port.js";
export { loadProperties, named } from "./properties.js";
