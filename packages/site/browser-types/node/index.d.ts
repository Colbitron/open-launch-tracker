// Stands in for Node's types in the browser code's TypeScript project, so
// that `process`, `Buffer` and the rest do not type-check there; see the
// typeRoots setting in tsconfig.json. The build tooling has the real ones,
// through tsconfig.node.json.
export {};
