// src/loader/registry.ts
var KEY = /* @__PURE__ */ Symbol.for("@antv/l7@3/loaders");
function getLoaderRegistry() {
  const scope = globalThis;
  return scope[KEY] ?? (scope[KEY] = {});
}

export {
  getLoaderRegistry
};
