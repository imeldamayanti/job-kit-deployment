// The web build's stand-in for `wxt/browser` (aliased in web/vite.config.ts). There is no extension API on a website. Platform
// code that needs one is swapped for a web version (src/web/platform); whatever is left throws as soon as it is called, instead
// of failing quietly. Reading a property is allowed, so importing a module never breaks.
const UNAVAILABLE = 'browser API unavailable on web'

function unavailable(): unknown {
  return new Proxy(function unavailableCall() {}, {
    get: (_target, property) => (property === 'then' ? undefined : unavailable()),
    apply: () => {
      throw new Error(UNAVAILABLE)
    },
    construct: () => {
      throw new Error(UNAVAILABLE)
    },
  })
}

export const browser = unavailable() as typeof import('wxt/browser').browser
